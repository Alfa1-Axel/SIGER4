-- SIGER4 - Alertas Regionales: despachador de avisos y falta de respuesta (v1.21.0)
--
-- Sexta y última parte del módulo. Los avisos no dependen de que alguien tenga la aplicación abierta: una tarea programada de la
-- base (pg_cron) corre cada 15 segundos (si la versión de pg_cron no admite segundos, cada minuto) y hace tres cosas:
--   1. Repite el aviso cada 60 segundos a los cuarteles que no confirmaron (rondas numeradas: nunca se crea dos veces el mismo
--      aviso, aunque dos procesos corran a la vez).
--   2. A los cinco minutos sin confirmación marca "Sin respuesta", avisa a la Coordinación, a los delegados y a Informática y
--      deja la advertencia de contacto telefónico pendiente. El aviso al cuartel sigue repitiéndose.
--   3. Si hay avisos en cola, despierta a la Edge Function dispatch-regional-alerts, que los manda como notificación push.
--
-- La Edge Function usa estas funciones (solo con la clave de servicio): reclama avisos de a tandas sin pisarse con otra copia
-- (FOR UPDATE SKIP LOCKED), informa cómo salió cada uno y registra cuándo el dispositivo procesó la notificación.
-- No toca notifications ni send-push-system: el aviso de una alerta es otro canal, con su propia repetición.
--
-- También suma "Alertas Regionales" a la lista cerrada de módulos que se pueden nombrar en un aviso de actualización
-- (debe coincidir con supabase/functions/_shared/releaseAnnouncement.ts).
--
-- Es idempotente: se puede volver a correr.
set client_encoding = 'UTF8';

-- ============================================================
-- 1. Repeticiones y falta de respuesta
-- ============================================================

create or replace function regional_alerts_tick()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_repeated integer := 0;
  v_no_response integer := 0;
  v_state text;
  v_level text;
begin
  -- 1. Repeticiones: el cuartel sigue sin confirmar y le toca otra ronda.
  for v_row in
    select s.id, s.alert_id
    from regional_alert_stations s
    join regional_alerts a on a.id = s.alert_id
    where s.next_notice_at is not null
      and s.next_notice_at <= now() + interval '2 seconds'
      and s.state in ('pendiente', 'sin_respuesta')
      and s.lifted_at is null
      and a.status in ('activa', 'movilizacion_parcial', 'rojas_levantadas', 'amarillas_levantadas')
    order by s.next_notice_at, s.id
    limit 200
  loop
    -- Primero la convocatoria y después el cuartel (el mismo orden que las operaciones); si otra sesión los tiene, se salta:
    -- esa sesión ya está resolviendo el cuartel y la próxima corrida lo retoma.
    perform 1 from regional_alerts where id = v_row.alert_id for update skip locked;
    if not found then
      continue;
    end if;
    perform 1 from regional_alert_stations
     where id = v_row.id and next_notice_at is not null and next_notice_at <= now() + interval '2 seconds'
       and state in ('pendiente', 'sin_respuesta') and lifted_at is null
     for update skip locked;
    if not found then
      continue;
    end if;
    update regional_alert_stations set
      notice_round = notice_round + 1,
      next_notice_at = case when next_notice_at + interval '60 seconds' > now() then next_notice_at + interval '60 seconds' else now() + interval '60 seconds' end,
      updated_at = now()
    where id = v_row.id;
    perform ra_queue_notice(v_row.id, 'repeticion');
    v_repeated := v_repeated + 1;
  end loop;

  -- 2. Sin respuesta: cinco minutos desde que se emitió el nivel actual sin que nadie confirme.
  for v_row in
    select s.id, s.alert_id
    from regional_alert_stations s
    join regional_alerts a on a.id = s.alert_id
    where s.state = 'pendiente'
      and s.lifted_at is null
      and s.level_since <= now() - interval '5 minutes'
      and a.status in ('activa', 'movilizacion_parcial', 'rojas_levantadas', 'amarillas_levantadas')
    order by s.level_since, s.id
    limit 200
  loop
    perform 1 from regional_alerts where id = v_row.alert_id for update skip locked;
    if not found then
      continue;
    end if;
    select state, level into v_state, v_level from regional_alert_stations
     where id = v_row.id and state = 'pendiente' and lifted_at is null and level_since <= now() - interval '5 minutes'
     for update skip locked;
    if v_state is null then
      continue;
    end if;
    update regional_alert_stations set
      state = 'sin_respuesta',
      no_response_at = now(),
      pending_contact_since = now(),
      updated_at = now(),
      version = version + 1
    where id = v_row.id;
    perform ra_log(v_row.alert_id, v_row.id, 'sin_respuesta', 'pendiente', 'sin_respuesta', null, null, 'Pasaron 5 minutos sin confirmación de recepción');
    perform ra_queue_control_notice(v_row.alert_id, v_row.id, 'sin_respuesta', null, v_level);
    v_no_response := v_no_response + 1;
  end loop;

  return jsonb_build_object('repeated', v_repeated, 'no_response', v_no_response);
end;
$$;

-- Lo que corre la tarea programada: la pasada anterior y, si hay avisos pendientes, el empujón al despachador.
create or replace function regional_alerts_run()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  v_result := regional_alerts_tick();
  if exists (
    select 1 from regional_alert_push_attempts
    where status = 'pendiente' or (status = 'enviando' and claimed_at < now() - interval '2 minutes')
  ) then
    perform regional_alerts_kick();
    v_result := v_result || jsonb_build_object('kicked', true);
  end if;
  return v_result;
end;
$$;

-- ============================================================
-- 2. Funciones del despachador (Edge Function, clave de servicio)
-- ============================================================

-- Reclama hasta p_limit avisos pendientes (o trabados hace más de 2 minutos) y devuelve lo necesario para armar cada notificación.
-- Dos despachadores a la vez nunca reciben el mismo aviso. Los que ya no corresponden (la alerta se levantó, el cuartel ya
-- confirmó) se descartan acá y no se mandan.
create or replace function regional_alert_claim_attempts(p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  -- Los que se intentaron tres veces sin éxito dejan de reintentarse.
  update regional_alert_push_attempts
     set status = 'fallido', error_message = coalesce(error_message, 'Se agotaron los reintentos')
   where status = 'enviando' and claimed_at < now() - interval '2 minutes' and tries >= 3;

  -- Ya no corresponden: repeticiones y emisiones de un cuartel que confirmó o se levantó.
  update regional_alert_push_attempts a
     set status = 'omitido', error_message = 'Ya no corresponde enviarlo'
   from regional_alert_stations s
   where a.alert_station_id = s.id
     and a.status = 'pendiente'
     and a.kind in ('emision', 'repeticion', 'escalada', 'sin_respuesta', 'receptor_agregado')
     and (s.lifted_at is not null or s.state not in ('pendiente', 'sin_respuesta') or a.level is distinct from s.level);

  with picked as (
    select a.id
    from regional_alert_push_attempts a
    where a.status = 'pendiente' or (a.status = 'enviando' and a.claimed_at < now() - interval '2 minutes' and a.tries < 3)
    order by a.created_at, a.id
    limit least(greatest(coalesce(p_limit, 50), 1), 200)
    for update skip locked
  ), claimed as (
    update regional_alert_push_attempts a
       set status = 'enviando', claimed_at = now(), tries = tries + 1
      from picked
     where a.id = picked.id
    returning a.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'attempt_id', c.id,
    'ack_token', c.ack_token,
    'kind', c.kind,
    'level', c.level,
    'notice_round', c.notice_round,
    'tries', c.tries,
    'profile_id', c.profile_id,
    'alert_id', c.alert_id,
    'alert_station_id', c.alert_station_id,
    'alert', jsonb_build_object(
      'code', al.code,
      'kind', al.kind,
      'status', al.status,
      'description', al.description,
      'collaboration_needed', al.collaboration_needed,
      'requesting_station_name', al.requesting_station_name,
      'reference_point', al.reference_point,
      'location_url', al.location_url,
      'general_instructions', al.general_instructions
    ),
    'station', case when s.id is null then null else jsonb_build_object(
      'name', s.station_name,
      'level', s.level,
      'state', s.state,
      'red_instructions', s.red_instructions,
      'red_reference_point', s.red_reference_point,
      'red_location_url', s.red_location_url,
      'responsible_name', s.responsible_name,
      'moving', s.state = 'desplazandose',
      'direct_red', s.direct_red
    ) end
  ) order by c.created_at, c.id), '[]'::jsonb)
  into v_result
  from claimed c
  join regional_alerts al on al.id = c.alert_id
  left join regional_alert_stations s on s.id = c.alert_station_id;
  return v_result;
end;
$$;

-- Cómo salió un aviso. Un fallo se reintenta (hasta tres veces) en la próxima corrida. error_message nunca lleva claves ni
-- datos de la suscripción: solo el código de respuesta y un texto corto.
create or replace function regional_alert_finish_attempt(
  p_id uuid,
  p_status text,
  p_subscriptions integer default null,
  p_sent integer default null,
  p_http_status integer default null,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tries integer;
  v_status text;
begin
  if p_status not in ('enviado', 'sin_dispositivos', 'fallido', 'omitido') then
    raise exception 'Estado de aviso no válido.' using errcode = '22023';
  end if;
  select tries into v_tries from regional_alert_push_attempts where id = p_id and status = 'enviando' for update;
  if not found then
    return;
  end if;
  v_status := case when p_status = 'fallido' and v_tries < 3 then 'pendiente' else p_status end;
  update regional_alert_push_attempts set
    status = v_status,
    sent_at = case when p_status in ('enviado', 'sin_dispositivos') then now() else sent_at end,
    subscriptions_count = p_subscriptions,
    sent_count = p_sent,
    http_status = p_http_status,
    error_message = left(p_error, 500)
  where id = p_id;
end;
$$;

-- El service worker informa que el dispositivo procesó la notificación. No es "la persona la vio": solo que llegó al aparato.
-- El token es de un solo uso y no se puede adivinar.
create or replace function regional_alert_ack_attempt(p_token text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated integer;
begin
  if p_token is null or char_length(p_token) < 16 then
    return false;
  end if;
  update regional_alert_push_attempts set processed_at = now() where ack_token = p_token and processed_at is null;
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

revoke all on function regional_alerts_tick(), regional_alerts_run(), regional_alert_claim_attempts(integer),
  regional_alert_finish_attempt(uuid, text, integer, integer, integer, text), regional_alert_ack_attempt(text) from public, anon, authenticated;
grant execute on function regional_alerts_tick(), regional_alerts_run(), regional_alert_claim_attempts(integer),
  regional_alert_finish_attempt(uuid, text, integer, integer, integer, text), regional_alert_ack_attempt(text) to service_role;

-- ============================================================
-- 3. Tarea programada
-- ============================================================

-- Cada 15 segundos; si esta versión de pg_cron no entiende segundos, cada minuto (las repeticiones salen igual, con hasta 60
-- segundos de demora). Se reemplaza si ya existía.
do $cron$
begin
  if to_regnamespace('cron') is not null then
    begin
      perform cron.unschedule('siger4-regional-alerts');
    exception when others then
      null;
    end;
    begin
      perform cron.schedule('siger4-regional-alerts', '15 seconds', 'select regional_alerts_run()');
    exception when others then
      perform cron.schedule('siger4-regional-alerts', '* * * * *', 'select regional_alerts_run()');
    end;
  end if;
end;
$cron$;

-- ============================================================
-- 4. Aviso de actualización: el módulo se puede nombrar
-- ============================================================

create or replace function release_modules()
returns text[]
language sql
immutable
set search_path = public
as $$
  select array[
    'Inicio', 'Usuarios y roles', 'Cuarteles', 'Efectivos', 'Asistencia', 'Móviles', 'Departamentos', 'Informes y actas',
    'Escuela', 'Avales', 'Documentos', 'Inventario', 'Calendario', 'Mapa Regional', 'Reportes', 'Notificaciones',
    'Mi perfil', 'Seguridad', 'Alertas Regionales'
  ]::text[];
$$;

create or replace function release_module_route(p_module text)
returns text
language sql
immutable
set search_path = public
as $$
  select case p_module
    when 'Inicio' then '/panel'
    when 'Usuarios y roles' then '/usuarios'
    when 'Cuarteles' then '/cuarteles'
    when 'Departamentos' then '/departamentos'
    when 'Escuela' then '/escuela'
    when 'Avales' then '/escuela/avales'
    when 'Documentos' then '/documentos'
    when 'Inventario' then '/inventario'
    when 'Calendario' then '/calendario'
    when 'Mapa Regional' then '/mapa'
    when 'Reportes' then '/reportes'
    when 'Notificaciones' then '/notificaciones'
    when 'Mi perfil' then '/ajustes'
    when 'Alertas Regionales' then '/alertas-regionales'
    else null
  end;
$$;
