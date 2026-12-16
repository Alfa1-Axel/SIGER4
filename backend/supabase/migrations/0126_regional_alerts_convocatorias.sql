-- SIGER4 - Alertas Regionales: crear, emitir, escalar y confirmar convocatorias (v1.21.0)
--
-- Tercera parte del módulo. Acá están las operaciones de la Coordinación sobre una convocatoria (crear, emitir, modificar,
-- sumar cuarteles, cambiar receptores, pasar de amarilla a roja) y la confirmación de recepción de quien recibe el aviso.
-- La respuesta del cuartel (ficha de recursos, desplazamiento, retorno), el levantamiento y la finalización están en 0127.
--
-- Reglas que valen para todas las funciones:
--   * Siempre se bloquea primero la convocatoria y después sus cuarteles (ra_lock_alert), en ese orden, para que dos personas
--     que operan a la vez no se trabén entre sí; el primero que llega gana y el segundo ve el estado ya cambiado.
--   * Las horas son las del servidor (now()); nadie manda una hora ni una autoría.
--   * Cada cambio queda en la línea de tiempo y en la auditoría (ra_log) y, si corresponde, genera avisos (ra_queue_*), que
--     manda aparte el despachador (0129): nunca dependen de que la Coordinación tenga la aplicación abierta.
--   * Los avisos de un mismo cuartel se numeran (notice_round) sin repetirse nunca, aunque pase de amarilla a roja.
--
-- Es idempotente: se puede volver a correr.
set client_encoding = 'UTF8';

-- ============================================================
-- 1. Bloqueo, avisos y cálculo del estado
-- ============================================================

-- Bloquea la convocatoria (siempre antes que sus cuarteles) y la devuelve.
create or replace function ra_lock_alert(p_alert uuid)
returns regional_alerts
language plpgsql
security definer
set search_path = public
as $$
declare
  v_alert regional_alerts%rowtype;
begin
  select * into v_alert from regional_alerts where id = p_alert for update;
  if v_alert.id is null then
    raise exception 'La convocatoria no existe o no tenés acceso.' using errcode = '42501';
  end if;
  return v_alert;
end;
$$;

-- Estado de la convocatoria, calculado a partir de sus cuarteles. No toca borradores ni convocatorias finalizadas.
create or replace function ra_recompute_alert(p_alert uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_new text;
  v_moving integer;
  v_active integer;
  v_active_red integer;
  v_active_yellow integer;
  v_lifted_red integer;
  v_lifted_yellow integer;
  v_last_level text;
begin
  select status into v_status from regional_alerts where id = p_alert;
  if v_status is null or v_status not in ('activa', 'movilizacion_parcial', 'rojas_levantadas', 'amarillas_levantadas') then
    return v_status;
  end if;
  select
    count(*) filter (where state = 'desplazandose' and lifted_at is null),
    count(*) filter (where lifted_at is null and state <> 'retorno'),
    count(*) filter (where level = 'roja' and lifted_at is null and state <> 'retorno'),
    count(*) filter (where level = 'amarilla' and lifted_at is null and state <> 'retorno'),
    count(*) filter (where lifted_at is not null and lifted_level = 'roja'),
    count(*) filter (where lifted_at is not null and lifted_level = 'amarilla')
  into v_moving, v_active, v_active_red, v_active_yellow, v_lifted_red, v_lifted_yellow
  from regional_alert_stations where alert_id = p_alert;

  if v_moving > 0 then
    v_new := 'movilizacion_parcial';
  elsif v_active > 0 then
    if v_active_red = 0 and v_active_yellow > 0 and v_lifted_red > 0 then
      v_new := 'rojas_levantadas';
    elsif v_active_yellow = 0 and v_active_red > 0 and v_lifted_yellow > 0 then
      v_new := 'amarillas_levantadas';
    else
      v_new := 'activa';
    end if;
  else
    select lifted_level into v_last_level from regional_alert_stations
     where alert_id = p_alert and lifted_at is not null order by lifted_at desc, id limit 1;
    v_new := case when v_last_level = 'roja' then 'rojas_levantadas' when v_last_level = 'amarilla' then 'amarillas_levantadas' else 'activa' end;
  end if;

  if v_new is distinct from v_status then
    update regional_alerts set status = v_new, updated_at = now(), version = version + 1 where id = p_alert;
    perform ra_log(p_alert, null, 'estado_convocatoria', v_status, v_new, null, null, null);
  end if;
  return v_new;
end;
$$;

-- Una convocatoria finalizada sin unidades en camino se archiva (no se borra).
create or replace function ra_archive_if_done(p_alert uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  select status into v_status from regional_alerts where id = p_alert;
  if v_status <> 'finalizada' then
    return false;
  end if;
  if exists (select 1 from regional_alert_stations where alert_id = p_alert and state = 'desplazandose') then
    return false;
  end if;
  update regional_alerts set status = 'archivada', archived_at = now(), updated_at = now(), version = version + 1 where id = p_alert;
  perform ra_log(p_alert, null, 'convocatoria_archivada', 'finalizada', 'archivada', null, null, 'Sin unidades pendientes de retorno');
  return true;
end;
$$;

-- Encola un aviso para todas las personas que reciben hoy ese cuartel. No repite: el mismo (cuartel, persona, tipo, ronda) se
-- crea una sola vez aunque dos procesos corran a la vez.
create or replace function ra_queue_notice(p_alert_station uuid, p_kind text, p_level text default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  insert into regional_alert_push_attempts (alert_id, alert_station_id, profile_id, kind, notice_round, level)
  select s.alert_id, s.id, r.profile_id, p_kind, s.notice_round, coalesce(p_level, s.level)
  from regional_alert_stations s
  join regional_alert_receivers r on r.alert_station_id = s.id and r.removed_at is null and r.profile_id is not null
  where s.id = p_alert_station
  on conflict (alert_station_id, profile_id, kind, notice_round)
    where alert_station_id is not null and profile_id is not null and kind in ('emision', 'repeticion', 'escalada', 'sin_respuesta')
    do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Lo mismo para personas puntuales (receptores recién agregados).
create or replace function ra_queue_notice_to(p_alert_station uuid, p_kind text, p_profiles uuid[], p_level text default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  insert into regional_alert_push_attempts (alert_id, alert_station_id, profile_id, kind, notice_round, level)
  select s.alert_id, s.id, x, p_kind, s.notice_round, coalesce(p_level, s.level)
  from regional_alert_stations s, unnest(coalesce(p_profiles, '{}')) x
  where s.id = p_alert_station
  on conflict (alert_station_id, profile_id, kind, notice_round)
    where alert_station_id is not null and profile_id is not null and kind in ('emision', 'repeticion', 'escalada', 'sin_respuesta')
    do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Aviso a quienes operan la Regional (falta de respuesta, movilización, retorno). p_exclude: quien hizo la acción.
create or replace function ra_queue_control_notice(p_alert uuid, p_alert_station uuid, p_kind text, p_exclude uuid default null, p_level text default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
  v_region uuid;
  v_round integer := 0;
begin
  select region_id into v_region from regional_alerts where id = p_alert;
  if p_alert_station is not null then
    select notice_round into v_round from regional_alert_stations where id = p_alert_station;
  end if;
  insert into regional_alert_push_attempts (alert_id, alert_station_id, profile_id, kind, notice_round, level)
  select p_alert, p_alert_station, c.profile_id, p_kind, coalesce(v_round, 0), p_level
  from ra_control_profiles(v_region) c
  where p_exclude is null or c.profile_id <> p_exclude
  on conflict (alert_station_id, profile_id, kind, notice_round)
    where alert_station_id is not null and profile_id is not null and kind in ('emision', 'repeticion', 'escalada', 'sin_respuesta')
    do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Despertar inmediato del despachador (Edge Function dispatch-regional-alerts). Es solo un empujón: si falla o la función
-- no está configurada, el despachador igual levanta lo pendiente en su próxima corrida (0129). Nunca rompe la operación.
create or replace function regional_alerts_kick()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_project_url text;
  v_cron_secret text;
begin
  v_project_url := nullif(trim(get_system_setting('project_url')), '');
  v_cron_secret := nullif(trim(get_system_setting('cron_shared_secret')), '');
  if v_project_url is null or v_cron_secret is null then
    return;
  end if;
  perform net.http_post(
    url := v_project_url || '/functions/v1/dispatch-regional-alerts',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_cron_secret),
    body := jsonb_build_object('source', 'kick')
  );
exception
  when others then
    null;
end;
$$;

-- Agrega receptores a un cuartel convocado, comprobando que se puede. Devuelve los que entraron (los que ya estaban no).
--   * Pertenecer al cuartel, estar cargado como receptor configurado de ese cuartel, o ser de Coordinación (informatica_r4,
--     Coordinador Regional, delegado activo). En un simulacro, la autoridad puede elegir a cualquier persona.
--   * Nadie se agrega a sí mismo por fuera de eso: esta función solo la llaman las operaciones de quien opera, nunca la API.
create or replace function ra_add_receivers(p_alert_station uuid, p_profiles uuid[], p_actor uuid)
returns uuid[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row regional_alert_stations%rowtype;
  v_alert regional_alerts%rowtype;
  v_id uuid;
  v_profile profiles%rowtype;
  v_added uuid[] := '{}';
  v_in_station boolean;
begin
  select * into v_row from regional_alert_stations where id = p_alert_station;
  select * into v_alert from regional_alerts where id = v_row.alert_id;
  foreach v_id in array (select coalesce(array_agg(distinct x), '{}') from unnest(coalesce(p_profiles, '{}')) x where x is not null) loop
    select * into v_profile from profiles where id = v_id;
    if v_profile.id is null or not v_profile.is_active then
      raise exception 'Una de las personas elegidas como receptora no existe o está inactiva.';
    end if;
    if exists (select 1 from regional_alert_receivers where alert_station_id = p_alert_station and profile_id = v_id and removed_at is null) then
      continue;
    end if;
    if not exists (select 1 from user_roles ur where ur.profile_id = v_id and ur.role <> 'invitado') then
      raise exception '% no tiene un rol que le permita recibir alertas.', v_profile.full_name;
    end if;
    v_in_station := ra_profile_in_station(v_id, v_row.station_id);
    if not (
      v_in_station
      or exists (select 1 from regional_alert_station_receivers r where r.station_id = v_row.station_id and r.profile_id = v_id)
      or v_id in (select profile_id from ra_control_profiles(v_alert.region_id))
      or (v_alert.kind = 'simulacro' and ra_is_authority())
    ) then
      raise exception '% no pertenece al cuartel % ni es de la Coordinación Regional: no puede ser receptor.', v_profile.full_name, v_row.station_name;
    end if;
    insert into regional_alert_receivers (alert_id, alert_station_id, profile_id, profile_name, outside_station, added_by)
    values (v_row.alert_id, p_alert_station, v_id, v_profile.full_name, not v_in_station, p_actor);
    v_added := v_added || v_id;
  end loop;
  return v_added;
end;
$$;

-- Reemplaza los receptores activos de un cuartel convocado. Devuelve las personas nuevas.
create or replace function ra_replace_receivers(p_alert_station uuid, p_profiles uuid[], p_actor uuid)
returns uuid[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[];
  v_added uuid[];
  v_old jsonb;
  v_new jsonb;
  v_state text;
begin
  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(coalesce(p_profiles, '{}')) x where x is not null;
  if coalesce(array_length(v_ids, 1), 0) = 0 then
    raise exception 'El cuartel necesita al menos un receptor.';
  end if;
  if array_length(v_ids, 1) > 20 then
    raise exception 'Un cuartel no puede tener más de 20 receptores en una convocatoria.';
  end if;
  select coalesce(jsonb_agg(profile_name order by profile_name), '[]'::jsonb) into v_old
    from regional_alert_receivers where alert_station_id = p_alert_station and removed_at is null;
  v_added := ra_add_receivers(p_alert_station, v_ids, p_actor);
  update regional_alert_receivers
     set removed_at = now(), removed_by = p_actor
   where alert_station_id = p_alert_station and removed_at is null and (profile_id is null or not (profile_id = any (v_ids)));
  select coalesce(jsonb_agg(profile_name order by profile_name), '[]'::jsonb) into v_new
    from regional_alert_receivers where alert_station_id = p_alert_station and removed_at is null;
  if v_old is distinct from v_new then
    select state into v_state from regional_alert_stations where id = p_alert_station;
    perform ra_log((select alert_id from regional_alert_stations where id = p_alert_station), p_alert_station, 'receptores_modificados', v_state, v_state, v_old, v_new, null);
  end if;
  return v_added;
end;
$$;

-- Resuelve los receptores de un cuartel al crear: los elegidos; si no hay, los configurados; en un simulacro, todo el cuartel si se pide.
create or replace function ra_pick_receivers(p_item jsonb, p_station uuid, p_kind text, p_station_name text)
returns uuid[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[] := '{}';
begin
  if jsonb_typeof(p_item -> 'receivers') = 'array' then
    select coalesce(array_agg(distinct (x #>> '{}')::uuid), '{}') into v_ids from jsonb_array_elements(p_item -> 'receivers') x;
  end if;
  if p_kind = 'simulacro' and coalesce((p_item ->> 'all_members')::boolean, false) then
    select coalesce(array_agg(distinct pid), '{}') into v_ids
    from (
      select unnest(v_ids) as pid
      union
      select p.id from profiles p
      where p.is_active and ra_profile_in_station(p.id, p_station)
        and exists (select 1 from user_roles ur where ur.profile_id = p.id and ur.role <> 'invitado')
    ) q;
  end if;
  if coalesce(array_length(v_ids, 1), 0) = 0 then
    select coalesce(array_agg(profile_id), '{}') into v_ids from regional_alert_station_receivers where station_id = p_station;
  end if;
  if coalesce(array_length(v_ids, 1), 0) = 0 then
    raise exception 'El cuartel % no tiene receptores. Elegí al menos uno o pedí a la Coordinación que los configure.', p_station_name;
  end if;
  return v_ids;
end;
$$;

-- Agrega al borrador (o a la convocatoria en curso) los cuarteles de una lista [{station_id, level, receivers, all_members}].
create or replace function ra_insert_stations(p_alert uuid, p_items jsonb, p_actor uuid)
returns uuid[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_alert regional_alerts%rowtype;
  v_item jsonb;
  v_station stations%rowtype;
  v_level text;
  v_row_id uuid;
  v_ids uuid[] := '{}';
  v_seen uuid[] := '{}';
  v_red_text text;
begin
  select * into v_alert from regional_alerts where id = p_alert;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Elegí al menos un cuartel.';
  end if;
  if jsonb_array_length(p_items) > 60 then
    raise exception 'Una convocatoria no puede tener más de 60 cuarteles.';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_station from stations where id = nullif(v_item ->> 'station_id', '')::uuid;
    if v_station.id is null then
      raise exception 'Uno de los cuarteles elegidos no existe.';
    end if;
    if v_station.id = any (v_seen) then
      raise exception 'El cuartel % está repetido en la lista.', v_station.name;
    end if;
    v_seen := v_seen || v_station.id;
    if v_station.region_id is distinct from v_alert.region_id then
      raise exception 'El cuartel % no es de la Regional de la convocatoria.', v_station.name;
    end if;
    if exists (select 1 from regional_alert_stations where alert_id = p_alert and station_id = v_station.id) then
      raise exception 'El cuartel % ya está en esta convocatoria. Para pasarlo de amarilla a roja usá "Pasar a roja".', v_station.name;
    end if;
    v_level := coalesce(nullif(v_item ->> 'level', ''), 'amarilla');
    if v_level not in ('amarilla', 'roja') then
      raise exception 'El nivel de alerta tiene que ser amarilla o roja.';
    end if;
    v_red_text := nullif(btrim(coalesce(v_item ->> 'red_instructions', '')), '');
    insert into regional_alert_stations (alert_id, station_id, station_name, level, direct_red, red_instructions)
    values (p_alert, v_station.id, v_station.name, v_level, v_level = 'roja', case when v_level = 'roja' then v_red_text end)
    returning id into v_row_id;
    perform ra_add_receivers(v_row_id, ra_pick_receivers(v_item, v_station.id, v_alert.kind, v_station.name), p_actor);
    v_ids := v_ids || v_row_id;
  end loop;
  return v_ids;
end;
$$;

-- Pone en marcha los cuarteles recién cargados de una convocatoria ya emitida: marca la hora del nivel, arma el ciclo de
-- avisos (primera tanda ahora, repetición cada 60 segundos hasta que alguien confirme) y deja el primer aviso en cola.
create or replace function ra_start_stations(p_alert_station_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_row regional_alert_stations%rowtype;
begin
  foreach v_id in array coalesce(p_alert_station_ids, '{}') loop
    update regional_alert_stations
       set yellow_at = case when level = 'amarilla' then now() else yellow_at end,
           red_at = case when level = 'roja' then now() else red_at end,
           level_since = now(),
           notice_round = 0,
           next_notice_at = now() + interval '60 seconds',
           state = 'pendiente',
           updated_at = now()
     where id = v_id
     returning * into v_row;
    perform ra_queue_notice(v_id, 'emision');
    perform ra_log(v_row.alert_id, v_id, case when v_row.direct_red then 'roja_directa_emitida' else 'amarilla_emitida' end, null, 'pendiente', null,
      jsonb_build_object('nivel', v_row.level, 'receptores', (select coalesce(jsonb_agg(profile_name order by profile_name), '[]'::jsonb) from regional_alert_receivers where alert_station_id = v_id and removed_at is null)),
      null);
  end loop;
end;
$$;

revoke all on function ra_lock_alert(uuid), ra_recompute_alert(uuid), ra_archive_if_done(uuid), ra_queue_notice(uuid, text, text),
  ra_queue_notice_to(uuid, text, uuid[], text), ra_queue_control_notice(uuid, uuid, text, uuid, text), regional_alerts_kick(),
  ra_add_receivers(uuid, uuid[], uuid), ra_replace_receivers(uuid, uuid[], uuid), ra_pick_receivers(jsonb, uuid, text, text),
  ra_insert_stations(uuid, jsonb, uuid), ra_start_stations(uuid[]) from public, anon, authenticated;

-- ============================================================
-- 2. Crear y emitir
-- ============================================================

-- Emite un borrador: activa la convocatoria y arma los avisos de todos sus cuarteles.
create or replace function ra_issue_alert(p_alert uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_alert regional_alerts%rowtype;
  v_ids uuid[];
begin
  select * into v_alert from regional_alerts where id = p_alert;
  if v_alert.status <> 'borrador' then
    raise exception 'La convocatoria ya fue emitida.';
  end if;
  select coalesce(array_agg(id order by station_name), '{}') into v_ids from regional_alert_stations where alert_id = p_alert;
  if coalesce(array_length(v_ids, 1), 0) = 0 then
    raise exception 'La convocatoria necesita al menos un cuartel.';
  end if;
  if exists (
    select 1 from regional_alert_stations s
    where s.alert_id = p_alert and not exists (select 1 from regional_alert_receivers r where r.alert_station_id = s.id and r.removed_at is null)
  ) then
    raise exception 'Todos los cuarteles necesitan al menos un receptor.';
  end if;
  update regional_alerts set status = 'activa', issued_at = now(), issued_by = p_actor, updated_at = now(), version = version + 1 where id = p_alert;
  perform ra_log(p_alert, null, 'convocatoria_emitida', 'borrador', 'activa', null,
    jsonb_build_object('tipo', v_alert.kind, 'cuarteles', (select jsonb_agg(station_name || ' (' || level || ')' order by station_name) from regional_alert_stations where alert_id = p_alert)),
    v_alert.description);
  perform ra_start_stations(v_ids);
  perform regional_alerts_kick();
end;
$$;

revoke all on function ra_issue_alert(uuid, uuid) from public, anon, authenticated;

-- Crea una convocatoria (en borrador o emitida). p_payload:
--   kind ('real' | 'simulacro'), description, requesting_station_id | requesting_station_name, collaboration_needed, reference_point,
--   latitude, longitude, location_url, general_instructions, stations: [{station_id, level, receivers: [uuid], all_members, red_instructions}]
create or replace function regional_alert_create(p_payload jsonb, p_issue boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := ra_require_user();
  v_actor_name text;
  v_kind text;
  v_description text;
  v_region uuid;
  v_first uuid;
  v_req_id uuid;
  v_req_name text;
  v_alert_id uuid;
  v_code text;
  v_ids uuid[];
begin
  if not ra_can_control() then
    raise exception 'Solo la Coordinación Regional, sus delegados o Informática pueden crear convocatorias.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'Faltan los datos de la convocatoria.';
  end if;
  v_kind := coalesce(nullif(p_payload ->> 'kind', ''), 'real');
  if v_kind not in ('real', 'simulacro') then
    raise exception 'El tipo de convocatoria no es válido.';
  end if;
  if v_kind = 'simulacro' and not ra_is_authority() then
    raise exception 'Solo la Coordinación Regional o Informática pueden iniciar un simulacro.' using errcode = '42501';
  end if;
  v_description := btrim(coalesce(p_payload ->> 'description', ''));
  if char_length(v_description) < 3 then
    raise exception 'Describí la emergencia o el motivo de la convocatoria.';
  end if;
  if jsonb_typeof(p_payload -> 'stations') is distinct from 'array' or jsonb_array_length(p_payload -> 'stations') = 0 then
    raise exception 'Elegí al menos un cuartel.';
  end if;

  -- Regional: la del primer cuartel elegido; ya se comprueba que todos sean de la misma y que quien crea opere en ella.
  v_first := nullif((p_payload -> 'stations' -> 0) ->> 'station_id', '')::uuid;
  select region_id into v_region from stations where id = v_first;
  if v_region is null then
    raise exception 'Uno de los cuarteles elegidos no existe.';
  end if;
  if not ra_control_in_region(v_region) then
    raise exception 'No tenés permiso para convocar cuarteles de esa Regional.' using errcode = '42501';
  end if;

  v_req_id := nullif(p_payload ->> 'requesting_station_id', '')::uuid;
  if v_req_id is not null then
    select name into v_req_name from stations where id = v_req_id and region_id = v_region;
    if v_req_name is null then
      raise exception 'El cuartel solicitante no es de la Regional.';
    end if;
  else
    v_req_name := nullif(btrim(coalesce(p_payload ->> 'requesting_station_name', '')), '');
    if v_req_name is null then
      raise exception 'Indicá qué cuartel (o quién) solicita la colaboración.';
    end if;
    if char_length(v_req_name) > 120 then
      raise exception 'El nombre del solicitante no puede superar los 120 caracteres.';
    end if;
  end if;

  select full_name into v_actor_name from profiles where id = v_actor;
  v_code := ra_next_code(v_kind);
  insert into regional_alerts (
    code, kind, status, region_id, requesting_station_id, requesting_station_name, description, collaboration_needed, reference_point,
    latitude, longitude, location_url, general_instructions, created_by, created_by_name
  ) values (
    v_code, v_kind, 'borrador', v_region, v_req_id, v_req_name, v_description,
    nullif(btrim(coalesce(p_payload ->> 'collaboration_needed', '')), ''),
    nullif(btrim(coalesce(p_payload ->> 'reference_point', '')), ''),
    nullif(p_payload ->> 'latitude', '')::numeric,
    nullif(p_payload ->> 'longitude', '')::numeric,
    nullif(btrim(coalesce(p_payload ->> 'location_url', '')), ''),
    nullif(btrim(coalesce(p_payload ->> 'general_instructions', '')), ''),
    v_actor, coalesce(v_actor_name, 'Sin nombre')
  ) returning id into v_alert_id;

  v_ids := ra_insert_stations(v_alert_id, p_payload -> 'stations', v_actor);
  perform ra_log(v_alert_id, null, 'convocatoria_creada', null, 'borrador', null,
    jsonb_build_object('tipo', v_kind, 'solicitante', v_req_name, 'cuarteles', (select jsonb_agg(station_name || ' (' || level || ')' order by station_name) from regional_alert_stations where alert_id = v_alert_id)),
    v_description);
  if coalesce(p_issue, true) then
    perform ra_issue_alert(v_alert_id, v_actor);
  end if;
  return jsonb_build_object('id', v_alert_id, 'code', v_code, 'status', (select status from regional_alerts where id = v_alert_id));
end;
$$;

-- Emite un borrador.
create or replace function regional_alert_issue(p_alert uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := ra_require_user();
  v_alert regional_alerts%rowtype;
begin
  v_alert := ra_lock_alert(p_alert);
  if not ra_control_in_region(v_alert.region_id) then
    raise exception 'No tenés permiso para operar esta convocatoria.' using errcode = '42501';
  end if;
  perform ra_issue_alert(p_alert, v_actor);
  return jsonb_build_object('id', p_alert, 'status', (select status from regional_alerts where id = p_alert));
end;
$$;

-- Modifica los datos de la convocatoria (descripción, ubicación, instrucciones...). Guarda lo anterior y avisa a los cuarteles.
create or replace function regional_alert_update(p_alert uuid, p_payload jsonb, p_expected_version integer default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := ra_require_user();
  v_alert regional_alerts%rowtype;
  v_new regional_alerts%rowtype;
  v_old jsonb;
  v_changed jsonb;
  v_station uuid;
  v_notify boolean := false;
begin
  v_alert := ra_lock_alert(p_alert);
  if not ra_control_in_region(v_alert.region_id) then
    raise exception 'No tenés permiso para operar esta convocatoria.' using errcode = '42501';
  end if;
  if v_alert.status in ('finalizada', 'archivada') then
    raise exception 'La convocatoria está finalizada: no se puede modificar.';
  end if;
  if p_expected_version is not null and p_expected_version <> v_alert.version then
    raise exception 'La convocatoria cambió mientras la editabas. Volvé a abrirla para ver la última versión.';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'Faltan los datos a modificar.';
  end if;
  v_new := v_alert;
  if p_payload ? 'description' then
    v_new.description := btrim(coalesce(p_payload ->> 'description', ''));
    if char_length(v_new.description) < 3 then
      raise exception 'Describí la emergencia o el motivo de la convocatoria.';
    end if;
  end if;
  if p_payload ? 'requesting_station_name' then
    v_new.requesting_station_name := nullif(btrim(coalesce(p_payload ->> 'requesting_station_name', '')), '');
    if v_new.requesting_station_name is null then
      raise exception 'Indicá qué cuartel (o quién) solicita la colaboración.';
    end if;
  end if;
  if p_payload ? 'collaboration_needed' then v_new.collaboration_needed := nullif(btrim(coalesce(p_payload ->> 'collaboration_needed', '')), ''); end if;
  if p_payload ? 'reference_point' then v_new.reference_point := nullif(btrim(coalesce(p_payload ->> 'reference_point', '')), ''); end if;
  if p_payload ? 'location_url' then v_new.location_url := nullif(btrim(coalesce(p_payload ->> 'location_url', '')), ''); end if;
  if p_payload ? 'general_instructions' then v_new.general_instructions := nullif(btrim(coalesce(p_payload ->> 'general_instructions', '')), ''); end if;
  if p_payload ? 'latitude' or p_payload ? 'longitude' then
    v_new.latitude := nullif(p_payload ->> 'latitude', '')::numeric;
    v_new.longitude := nullif(p_payload ->> 'longitude', '')::numeric;
  end if;

  v_old := jsonb_build_object('descripcion', v_alert.description, 'solicitante', v_alert.requesting_station_name, 'colaboracion', v_alert.collaboration_needed,
    'referencia', v_alert.reference_point, 'enlace', v_alert.location_url, 'instrucciones', v_alert.general_instructions, 'latitud', v_alert.latitude, 'longitud', v_alert.longitude);
  v_changed := jsonb_build_object('descripcion', v_new.description, 'solicitante', v_new.requesting_station_name, 'colaboracion', v_new.collaboration_needed,
    'referencia', v_new.reference_point, 'enlace', v_new.location_url, 'instrucciones', v_new.general_instructions, 'latitud', v_new.latitude, 'longitud', v_new.longitude);
  if v_old = v_changed then
    return jsonb_build_object('ok', true, 'changed', false, 'version', v_alert.version);
  end if;

  update regional_alerts set
    description = v_new.description,
    requesting_station_name = v_new.requesting_station_name,
    collaboration_needed = v_new.collaboration_needed,
    reference_point = v_new.reference_point,
    location_url = v_new.location_url,
    general_instructions = v_new.general_instructions,
    latitude = v_new.latitude,
    longitude = v_new.longitude,
    updated_at = now(),
    version = version + 1
  where id = p_alert;
  perform ra_log(p_alert, null, 'convocatoria_modificada', v_alert.status, v_alert.status, v_old, v_changed, null);

  -- Avisa a los cuarteles que siguen en la convocatoria; la tarjeta toma la descripción y las instrucciones nuevas.
  if v_alert.status <> 'borrador' then
    for v_station in select id from regional_alert_stations where alert_id = p_alert and lifted_at is null and state <> 'retorno' order by id loop
      perform ra_queue_notice(v_station, 'actualizacion');
      v_notify := true;
    end loop;
    if v_notify then
      perform regional_alerts_kick();
    end if;
  end if;
  return jsonb_build_object('ok', true, 'changed', true, 'version', v_alert.version + 1);
end;
$$;

-- Suma cuarteles a una convocatoria (en borrador, o en curso: entran de inmediato en el nivel que se elija, roja directa incluida).
create or replace function regional_alert_add_stations(p_alert uuid, p_stations jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := ra_require_user();
  v_alert regional_alerts%rowtype;
  v_ids uuid[];
begin
  v_alert := ra_lock_alert(p_alert);
  if not ra_control_in_region(v_alert.region_id) then
    raise exception 'No tenés permiso para operar esta convocatoria.' using errcode = '42501';
  end if;
  if v_alert.status in ('finalizada', 'archivada') then
    raise exception 'La convocatoria está finalizada: no se le pueden sumar cuarteles.';
  end if;
  v_ids := ra_insert_stations(p_alert, p_stations, v_actor);
  if v_alert.status <> 'borrador' then
    perform ra_start_stations(v_ids);
    perform ra_recompute_alert(p_alert);
    perform regional_alerts_kick();
  end if;
  return jsonb_build_object('ok', true, 'added', coalesce(array_length(v_ids, 1), 0));
end;
$$;

-- Saca un cuartel de un borrador (una convocatoria emitida no pierde cuarteles: se levantan).
create or replace function regional_alert_remove_station(p_alert_station uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_alert_id uuid;
  v_alert regional_alerts%rowtype;
  v_name text;
begin
  perform ra_require_user();
  select alert_id, station_name into v_alert_id, v_name from regional_alert_stations where id = p_alert_station;
  if v_alert_id is null then
    raise exception 'El cuartel no está en la convocatoria.';
  end if;
  v_alert := ra_lock_alert(v_alert_id);
  if not ra_control_in_region(v_alert.region_id) then
    raise exception 'No tenés permiso para operar esta convocatoria.' using errcode = '42501';
  end if;
  if v_alert.status <> 'borrador' then
    raise exception 'Una convocatoria emitida no pierde cuarteles: levantá la alerta del cuartel.';
  end if;
  delete from regional_alert_stations where id = p_alert_station;
  perform ra_log(v_alert_id, null, 'cuartel_quitado_borrador', null, null, jsonb_build_object('cuartel', v_name), null, null);
  return jsonb_build_object('ok', true);
end;
$$;

-- Cambia los receptores de un cuartel en una convocatoria (mientras está activa). Los nuevos reciben el aviso al instante;
-- si el cuartel todavía no confirmó, también entran en las repeticiones.
create or replace function regional_alert_set_receivers(p_alert_station uuid, p_profiles uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := ra_require_user();
  v_alert_id uuid;
  v_alert regional_alerts%rowtype;
  v_row regional_alert_stations%rowtype;
  v_added uuid[];
begin
  select alert_id into v_alert_id from regional_alert_stations where id = p_alert_station;
  if v_alert_id is null then
    raise exception 'El cuartel no está en la convocatoria.';
  end if;
  v_alert := ra_lock_alert(v_alert_id);
  if not ra_control_in_region(v_alert.region_id) then
    raise exception 'No tenés permiso para operar esta convocatoria.' using errcode = '42501';
  end if;
  if v_alert.status in ('finalizada', 'archivada') then
    raise exception 'La convocatoria está finalizada: no se pueden cambiar los receptores.';
  end if;
  select * into v_row from regional_alert_stations where id = p_alert_station for update;
  if v_row.lifted_at is not null or v_row.state in ('levantada', 'retorno') then
    raise exception 'La alerta de este cuartel ya terminó.';
  end if;
  v_added := ra_replace_receivers(p_alert_station, p_profiles, v_actor);
  if v_alert.status <> 'borrador' and coalesce(array_length(v_added, 1), 0) > 0 then
    perform ra_queue_notice_to(p_alert_station, 'receptor_agregado', v_added);
    perform regional_alerts_kick();
  end if;
  return jsonb_build_object('ok', true, 'added', coalesce(array_length(v_added, 1), 0));
end;
$$;

-- ============================================================
-- 3. Pasar de amarilla a roja
-- ============================================================

-- p_items: [{alert_station_id, red_instructions, red_reference_point, red_location_url, red_latitude, red_longitude, receivers}]
-- Cada cuartel elegido pasa a roja (estado "pendiente de recepción"), con su propia instrucción y ubicación si las tiene. La roja
-- acepta la respuesta completa del cuartel (la ficha de la amarilla), no se eligen recursos sueltos. El aviso rojo se repite
-- cada 60 segundos hasta que alguien confirme.
create or replace function regional_alert_escalate(p_alert uuid, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := ra_require_user();
  v_alert regional_alerts%rowtype;
  v_item jsonb;
  v_row regional_alert_stations%rowtype;
  v_count integer := 0;
  v_added uuid[];
  v_lat numeric;
  v_lon numeric;
begin
  v_alert := ra_lock_alert(p_alert);
  if not ra_control_in_region(v_alert.region_id) then
    raise exception 'No tenés permiso para operar esta convocatoria.' using errcode = '42501';
  end if;
  if v_alert.status in ('borrador', 'finalizada', 'archivada') then
    raise exception 'La convocatoria no está activa.';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Elegí al menos un cuartel para pasar a roja.';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_row from regional_alert_stations
     where id = nullif(v_item ->> 'alert_station_id', '')::uuid and alert_id = p_alert for update;
    if v_row.id is null then
      raise exception 'Uno de los cuarteles no está en la convocatoria.';
    end if;
    if v_row.level <> 'amarilla' or v_row.lifted_at is not null or v_row.state = 'levantada' then
      raise exception 'El cuartel % no está en alerta amarilla activa.', v_row.station_name;
    end if;
    v_lat := nullif(v_item ->> 'red_latitude', '')::numeric;
    v_lon := nullif(v_item ->> 'red_longitude', '')::numeric;
    update regional_alert_stations set
      level = 'roja',
      state = 'pendiente',
      red_at = now(),
      level_since = now(),
      notice_round = notice_round + 1,
      next_notice_at = now() + interval '60 seconds',
      no_response_at = null,
      responsible_profile_id = null,
      responsible_name = null,
      responsible_at = null,
      red_instructions = nullif(btrim(coalesce(v_item ->> 'red_instructions', '')), ''),
      red_reference_point = nullif(btrim(coalesce(v_item ->> 'red_reference_point', '')), ''),
      red_location_url = nullif(btrim(coalesce(v_item ->> 'red_location_url', '')), ''),
      red_latitude = v_lat,
      red_longitude = v_lon,
      updated_at = now(),
      version = version + 1
    where id = v_row.id;
    perform ra_log(p_alert, v_row.id, 'pasada_a_roja', v_row.state, 'pendiente',
      jsonb_build_object('nivel', 'amarilla', 'responsable', v_row.responsible_name, 'ficha', v_row.sheet_status),
      jsonb_build_object('nivel', 'roja', 'instrucciones', nullif(btrim(coalesce(v_item ->> 'red_instructions', '')), '')), null);
    if jsonb_typeof(v_item -> 'receivers') = 'array' then
      v_added := ra_replace_receivers(v_row.id,
        (select coalesce(array_agg((x #>> '{}')::uuid), '{}') from jsonb_array_elements(v_item -> 'receivers') x), v_actor);
    end if;
    perform ra_queue_notice(v_row.id, 'escalada', 'roja');
    v_count := v_count + 1;
  end loop;
  perform ra_recompute_alert(p_alert);
  perform regional_alerts_kick();
  return jsonb_build_object('ok', true, 'escalated', v_count);
end;
$$;

-- ============================================================
-- 4. Confirmación de recepción
-- ============================================================

-- "Recibir y preparar recursos" (amarilla) o "Roja recibida" (roja). Solo lo hace quien recibe el aviso de ese cuartel.
-- La primera confirmación gana: el cuartel responde por esa persona, se cortan las repeticiones y a los demás receptores
-- se les cierra el aviso. Una segunda confirmación (o dos a la vez) no duplica nada: informa quién ganó.
create or replace function regional_alert_acknowledge(p_alert_station uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := ra_require_user();
  v_actor_name text;
  v_alert_id uuid;
  v_alert regional_alerts%rowtype;
  v_row regional_alert_stations%rowtype;
  v_new_state text;
  v_others uuid[];
  v_inserted integer;
begin
  select alert_id into v_alert_id from regional_alert_stations where id = p_alert_station;
  if v_alert_id is null or not ra_is_station_receiver(p_alert_station) then
    raise exception 'No sos receptor de este aviso.' using errcode = '42501';
  end if;
  v_alert := ra_lock_alert(v_alert_id);
  select * into v_row from regional_alert_stations where id = p_alert_station for update;
  if v_alert.status in ('borrador', 'finalizada', 'archivada') or v_row.lifted_at is not null or v_row.state = 'levantada' then
    raise exception 'La alerta ya fue levantada.';
  end if;
  if v_row.state not in ('pendiente', 'sin_respuesta') then
    return jsonb_build_object('ok', true, 'already', true, 'state', v_row.state, 'level', v_row.level,
      'responsible_name', v_row.responsible_name, 'by_me', v_row.responsible_profile_id = v_actor);
  end if;
  select full_name into v_actor_name from profiles where id = v_actor;

  insert into regional_alert_confirmations (alert_id, alert_station_id, level, profile_id, profile_name)
  values (v_alert_id, p_alert_station, v_row.level, v_actor, coalesce(v_actor_name, 'Sin nombre'))
  on conflict (alert_station_id, level) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    -- Otra confirmación de este mismo nivel ya existe (no debería pasar con el estado bloqueado): no se duplica.
    select * into v_row from regional_alert_stations where id = p_alert_station;
    return jsonb_build_object('ok', true, 'already', true, 'state', v_row.state, 'level', v_row.level, 'responsible_name', v_row.responsible_name, 'by_me', false);
  end if;

  v_new_state := case when v_row.level = 'amarilla' then 'preparando' else 'roja_recibida' end;
  update regional_alert_stations set
    state = v_new_state,
    responsible_profile_id = v_actor,
    responsible_name = coalesce(v_actor_name, 'Sin nombre'),
    responsible_at = now(),
    next_notice_at = null,
    updated_at = now(),
    version = version + 1
  where id = p_alert_station;
  update regional_alert_receivers set first_seen_at = coalesce(first_seen_at, now())
   where alert_station_id = p_alert_station and profile_id = v_actor and removed_at is null;

  perform ra_log(v_alert_id, p_alert_station, case when v_row.level = 'amarilla' then 'amarilla_recibida' else 'roja_recibida' end, v_row.state, v_new_state, null,
    jsonb_build_object('responsable', v_actor_name, 'segundos_desde_el_aviso', round(extract(epoch from (now() - v_row.level_since)))), null);

  -- Los demás receptores del cuartel: se les cierra el aviso en el dispositivo (mismo tag) y dejan de recibir repeticiones.
  select coalesce(array_agg(r.profile_id), '{}') into v_others
    from regional_alert_receivers r
   where r.alert_station_id = p_alert_station and r.removed_at is null and r.profile_id is not null and r.profile_id <> v_actor;
  if coalesce(array_length(v_others, 1), 0) > 0 then
    perform ra_queue_notice_to(p_alert_station, 'confirmada', v_others);
  end if;
  update regional_alert_push_attempts
     set status = 'omitido', error_message = 'El cuartel ya confirmó la recepción'
   where alert_station_id = p_alert_station and status = 'pendiente' and kind in ('emision', 'repeticion', 'escalada', 'sin_respuesta', 'receptor_agregado');
  perform ra_recompute_alert(v_alert_id);
  perform regional_alerts_kick();
  return jsonb_build_object('ok', true, 'already', false, 'state', v_new_state, 'level', v_row.level, 'responsible_name', v_actor_name, 'by_me', true);
end;
$$;

revoke all on function regional_alert_create(jsonb, boolean), regional_alert_issue(uuid), regional_alert_update(uuid, jsonb, integer),
  regional_alert_add_stations(uuid, jsonb), regional_alert_remove_station(uuid), regional_alert_set_receivers(uuid, uuid[]),
  regional_alert_escalate(uuid, jsonb), regional_alert_acknowledge(uuid) from public, anon;
grant execute on function regional_alert_create(jsonb, boolean), regional_alert_issue(uuid), regional_alert_update(uuid, jsonb, integer),
  regional_alert_add_stations(uuid, jsonb), regional_alert_remove_station(uuid), regional_alert_set_receivers(uuid, uuid[]),
  regional_alert_escalate(uuid, jsonb), regional_alert_acknowledge(uuid) to authenticated;
