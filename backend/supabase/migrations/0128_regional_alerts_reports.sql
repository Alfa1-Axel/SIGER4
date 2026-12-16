-- SIGER4 - Alertas Regionales: informe de cada convocatoria y permisos temporales de acceso (v1.21.0)
--
-- Quinta parte del módulo. Al finalizar, cada convocatoria queda con su informe completo (se arma desde los datos guardados, que
-- no se pueden borrar, así que no cambia): identificador, real o simulacro, quién la pidió, descripción y ubicación, quién la
-- inició, cuarteles amarillos y rojos, receptores, confirmaciones y tiempos de respuesta, fichas, móviles, efectivos, capacidad
-- hídrica, equipamiento, responsables, unidades desplazadas y retornos, faltas de respuesta y contactos, cambios y reaperturas,
-- levantamientos, motivo de finalización y línea de tiempo completa.
--
-- Quién lo ve y lo descarga:
--   * Coordinador Regional e informatica_r4: siempre, en sus Regionales.
--   * Un delegado: el de las convocatorias que él creó.
--   * Un cuartel que participó: solo con un permiso de 24 horas que le da la Coordinación o Informática (solo ver, solo
--     descargar o ambas). Lo pide el propio cuartel (receptor de esa convocatoria o persona de un cuartel convocado); vence solo.
-- Cada consulta y cada descarga queda registrada.
--
-- Es idempotente: se puede volver a correr.
set client_encoding = 'UTF8';

-- ============================================================
-- 1. Quién puede ver o descargar
-- ============================================================

-- Participó de la convocatoria: es o fue receptor, o pertenece a un cuartel convocado.
create or replace function ra_participated(p_alert uuid, p_profile uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from regional_alert_receivers r where r.alert_id = p_alert and r.profile_id = p_profile)
      or exists (
        select 1 from regional_alert_stations s
        where s.alert_id = p_alert and s.station_id is not null and ra_profile_in_station(p_profile, s.station_id)
      );
$$;

-- 'view' | 'download': permiso de la sesión sobre el informe.
create or replace function ra_report_allowed(p_alert uuid, p_action text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile uuid := current_profile_id();
  v_region uuid;
  v_created_by uuid;
begin
  if v_profile is null then
    return false;
  end if;
  select region_id, created_by into v_region, v_created_by from regional_alerts where id = p_alert;
  if not found then
    return false;
  end if;
  if ra_authority_in_region(v_region) then
    return true;
  end if;
  if ra_is_delegate() and ra_control_in_region(v_region) and v_created_by = v_profile then
    return true;
  end if;
  return exists (
    select 1 from regional_alert_report_access x
    where x.alert_id = p_alert and x.requested_by = v_profile and x.status = 'otorgado' and x.expires_at > now()
      and ((p_action = 'view' and x.can_view) or (p_action = 'download' and x.can_download))
  );
end;
$$;

revoke all on function ra_participated(uuid, uuid), ra_report_allowed(uuid, text) from public, anon;
grant execute on function ra_report_allowed(uuid, text) to authenticated;

-- ============================================================
-- 2. El informe
-- ============================================================

create or replace function ra_build_report(p_alert uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_stations jsonb;
  v_timeline jsonb;
  v_avisos jsonb;
begin
  select coalesce(jsonb_agg(
    (ra_station_json(s.id, false) - 'station_phone' - 'station_whatsapp')
    || jsonb_build_object(
      'contacts', coalesce((
        select jsonb_agg(jsonb_build_object('channel', k.channel, 'outcome', k.outcome, 'contact_person', k.contact_person,
          'delegated_to', k.delegated_to, 'notes', k.notes, 'registered_by_name', k.registered_by_name, 'created_at', k.created_at) order by k.created_at)
        from regional_alert_contacts k where k.alert_station_id = s.id
      ), '[]'::jsonb),
      'yellow_response_seconds', (select round(extract(epoch from (c.confirmed_at - s.yellow_at)))::integer from regional_alert_confirmations c where c.alert_station_id = s.id and c.level = 'amarilla' and s.yellow_at is not null),
      'red_response_seconds', (select round(extract(epoch from (c.confirmed_at - s.red_at)))::integer from regional_alert_confirmations c where c.alert_station_id = s.id and c.level = 'roja' and s.red_at is not null),
      'notices', (
        select jsonb_build_object(
          'sent', count(*) filter (where a.status in ('enviado')),
          'processed', count(*) filter (where a.processed_at is not null),
          'failed', count(*) filter (where a.status in ('fallido', 'sin_dispositivos')),
          'total', count(*)
        ) from regional_alert_push_attempts a where a.alert_station_id = s.id
      )
    ) order by s.level desc, s.station_name), '[]'::jsonb)
  into v_stations
  from regional_alert_stations s where s.alert_id = p_alert;

  select coalesce(jsonb_agg(jsonb_build_object(
    'event_type', e.event_type, 'station_name', e.station_name, 'actor_name', e.actor_name,
    'old_state', e.old_state, 'new_state', e.new_state, 'detail', e.detail, 'created_at', e.created_at
  ) order by e.id), '[]'::jsonb) into v_timeline
  from regional_alert_events e where e.alert_id = p_alert;

  return jsonb_build_object(
    'alert', ra_alert_json(p_alert),
    'generated_at', now(),
    'stations', v_stations,
    'totals', (
      select jsonb_build_object(
        'stations', (select count(*) from regional_alert_stations where alert_id = p_alert),
        'yellow_stations', (select count(*) from regional_alert_stations where alert_id = p_alert and (yellow_at is not null)),
        'red_stations', (select count(*) from regional_alert_stations where alert_id = p_alert and red_at is not null),
        'moved_units', (select count(*) from regional_alert_stations s join regional_alert_units u on u.alert_station_id = s.id where s.alert_id = p_alert and s.deployed_at is not null),
        'moved_personnel', (select coalesce(sum(u.personnel_count), 0) from regional_alert_stations s join regional_alert_units u on u.alert_station_id = s.id where s.alert_id = p_alert and s.deployed_at is not null),
        'moved_water_liters', (select coalesce(sum(u.water_capacity_liters), 0) from regional_alert_stations s join regional_alert_units u on u.alert_station_id = s.id where s.alert_id = p_alert and s.deployed_at is not null),
        'offered_units', (select count(*) from regional_alert_units where alert_id = p_alert),
        'offered_personnel', (select coalesce(sum(personnel_count), 0) from regional_alert_units where alert_id = p_alert),
        'offered_water_liters', (select coalesce(sum(water_capacity_liters), 0) from regional_alert_units where alert_id = p_alert),
        'no_response', (select count(*) from regional_alert_stations where alert_id = p_alert and no_response_at is not null),
        'contacts', (select count(*) from regional_alert_contacts where alert_id = p_alert)
      )
    ),
    'timeline', v_timeline
  );
end;
$$;

revoke all on function ra_build_report(uuid) from public, anon, authenticated;

-- Ver el informe en pantalla.
create or replace function regional_alert_report_view(p_alert uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  perform ra_require_user();
  select status into v_status from regional_alerts where id = p_alert;
  if v_status is null or not ra_report_allowed(p_alert, 'view') then
    raise exception 'No tenés permiso para ver este informe.' using errcode = '42501';
  end if;
  if v_status not in ('finalizada', 'archivada') then
    raise exception 'El informe está disponible cuando la convocatoria se finaliza.';
  end if;
  perform ra_log(p_alert, null, 'informe_consultado', null, null, null, null, null);
  return ra_build_report(p_alert);
end;
$$;

-- Descargar el informe (PDF o CSV; el archivo lo arma la aplicación con estos datos). Cada descarga queda registrada.
create or replace function regional_alert_report_download(p_alert uuid, p_format text default 'pdf')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  perform ra_require_user();
  if coalesce(p_format, 'pdf') not in ('pdf', 'csv') then
    raise exception 'El formato de descarga no es válido.';
  end if;
  select status into v_status from regional_alerts where id = p_alert;
  if v_status is null or not ra_report_allowed(p_alert, 'download') then
    raise exception 'No tenés permiso para descargar este informe.' using errcode = '42501';
  end if;
  if v_status not in ('finalizada', 'archivada') then
    raise exception 'El informe está disponible cuando la convocatoria se finaliza.';
  end if;
  perform ra_log(p_alert, null, 'informe_descargado', null, null, null, jsonb_build_object('formato', coalesce(p_format, 'pdf')), null);
  return ra_build_report(p_alert);
end;
$$;

-- ============================================================
-- 3. Permisos temporales (24 horas)
-- ============================================================

-- Convocatorias finalizadas en las que participó la sesión, con su permiso actual sobre el informe. Es la lista del historial
-- de un cuartel: lo único que ve de una convocatoria pasada sin permiso es que existió y cómo se llamó.
create or replace function regional_alert_my_history()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile uuid := ra_require_user();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'alert_id', a.id,
      'code', a.code,
      'kind', a.kind,
      'status', a.status,
      'description', a.description,
      'finalized_at', a.finalized_at,
      'station_name', (select s.station_name from regional_alert_stations s where s.alert_id = a.id and s.station_id is not null and ra_profile_in_station(v_profile, s.station_id) order by s.station_name limit 1),
      'can_view', ra_report_allowed(a.id, 'view'),
      'can_download', ra_report_allowed(a.id, 'download'),
      'access', (
        select jsonb_build_object('status', x.status, 'can_view', x.can_view, 'can_download', x.can_download, 'expires_at', x.expires_at, 'requested_at', x.requested_at)
        from regional_alert_report_access x where x.alert_id = a.id and x.requested_by = v_profile order by x.requested_at desc limit 1
      )
    ) order by a.finalized_at desc nulls last)
    from regional_alerts a
    where a.status in ('finalizada', 'archivada') and ra_participated(a.id, v_profile)
  ), '[]'::jsonb);
end;
$$;

-- El cuartel pide acceso al informe de una convocatoria en la que participó.
create or replace function regional_alert_report_request_access(p_alert uuid, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile uuid := ra_require_user();
  v_name text;
  v_alert regional_alerts%rowtype;
  v_station_id uuid;
  v_station_name text;
begin
  select * into v_alert from regional_alerts where id = p_alert;
  if v_alert.id is null or not ra_participated(p_alert, v_profile) then
    raise exception 'Solo podés pedir el informe de una convocatoria en la que participó tu cuartel.' using errcode = '42501';
  end if;
  if v_alert.status not in ('finalizada', 'archivada') then
    raise exception 'El informe se puede pedir cuando la convocatoria se finaliza.';
  end if;
  if ra_report_allowed(p_alert, 'view') and ra_report_allowed(p_alert, 'download') then
    raise exception 'Ya tenés acceso vigente a este informe.';
  end if;
  if exists (select 1 from regional_alert_report_access where alert_id = p_alert and requested_by = v_profile and status = 'pendiente') then
    raise exception 'Ya tenés una solicitud pendiente para este informe.';
  end if;
  if char_length(coalesce(p_note, '')) > 500 then
    raise exception 'La nota no puede superar los 500 caracteres.';
  end if;
  select full_name into v_name from profiles where id = v_profile;
  select s.station_id, s.station_name into v_station_id, v_station_name
    from regional_alert_stations s
   where s.alert_id = p_alert and s.station_id is not null and ra_profile_in_station(v_profile, s.station_id)
   order by s.station_name limit 1;
  insert into regional_alert_report_access (alert_id, station_id, station_name, requested_by, requested_by_name, request_note)
  values (p_alert, v_station_id, v_station_name, v_profile, coalesce(v_name, 'Sin nombre'), nullif(btrim(coalesce(p_note, '')), ''));
  perform ra_log(p_alert, null, 'informe_acceso_solicitado', null, 'pendiente', null, jsonb_build_object('solicitante', v_name, 'cuartel', v_station_name), p_note);
  return jsonb_build_object('ok', true);
end;
$$;

-- Solicitudes y permisos: la autoridad ve los de su Regional (pendientes primero); cada persona, los suyos.
create or replace function regional_alert_report_access_list(p_alert uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile uuid := ra_require_user();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id,
      'alert_id', x.alert_id,
      'alert_code', a.code,
      'alert_kind', a.kind,
      'station_name', x.station_name,
      'requested_by', x.requested_by,
      'requested_by_name', x.requested_by_name,
      'requested_at', x.requested_at,
      'request_note', x.request_note,
      'status', x.status,
      'can_view', x.can_view,
      'can_download', x.can_download,
      'decided_by_name', x.decided_by_name,
      'decided_at', x.decided_at,
      'expires_at', x.expires_at,
      'active', x.status = 'otorgado' and x.expires_at > now()
    ) order by (x.status = 'pendiente') desc, x.requested_at desc)
    from regional_alert_report_access x
    join regional_alerts a on a.id = x.alert_id
    where (p_alert is null or x.alert_id = p_alert)
      and (ra_authority_in_region(a.region_id) or x.requested_by = v_profile)
  ), '[]'::jsonb);
end;
$$;

-- La Coordinación o Informática dan acceso por 24 horas: p_mode 'ver', 'descargar' o 'ambos'. Si la persona tiene una solicitud
-- pendiente, es esa; si no, se le da directamente (siempre a alguien que participó).
create or replace function regional_alert_report_grant(p_alert uuid, p_profile uuid, p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := ra_require_user();
  v_actor_name text;
  v_alert regional_alerts%rowtype;
  v_target profiles%rowtype;
  v_view boolean := p_mode in ('ver', 'ambos');
  v_download boolean := p_mode in ('descargar', 'ambos');
  v_expires timestamptz := now() + interval '24 hours';
  v_pending uuid;
  v_station_id uuid;
  v_station_name text;
begin
  if p_mode not in ('ver', 'descargar', 'ambos') then
    raise exception 'Elegí qué permitir: ver, descargar o ambas.';
  end if;
  select * into v_alert from regional_alerts where id = p_alert;
  if v_alert.id is null or not ra_authority_in_region(v_alert.region_id) then
    raise exception 'Solo la Coordinación Regional o Informática otorgan acceso a los informes.' using errcode = '42501';
  end if;
  if v_alert.status not in ('finalizada', 'archivada') then
    raise exception 'El informe está disponible cuando la convocatoria se finaliza.';
  end if;
  select * into v_target from profiles where id = p_profile;
  if v_target.id is null or not v_target.is_active then
    raise exception 'La persona no existe o está inactiva.';
  end if;
  if not ra_participated(p_alert, p_profile) then
    raise exception 'Solo se da acceso a quien participó de la convocatoria.';
  end if;
  select full_name into v_actor_name from profiles where id = v_actor;
  select id into v_pending from regional_alert_report_access where alert_id = p_alert and requested_by = p_profile and status = 'pendiente' for update;
  if v_pending is not null then
    update regional_alert_report_access set status = 'otorgado', can_view = v_view, can_download = v_download, decided_by = v_actor,
      decided_by_name = coalesce(v_actor_name, 'Sin nombre'), decided_at = now(), expires_at = v_expires where id = v_pending;
  else
    select s.station_id, s.station_name into v_station_id, v_station_name from regional_alert_stations s
     where s.alert_id = p_alert and s.station_id is not null and ra_profile_in_station(p_profile, s.station_id) order by s.station_name limit 1;
    insert into regional_alert_report_access (alert_id, station_id, station_name, requested_by, requested_by_name, status, can_view, can_download, decided_by, decided_by_name, decided_at, expires_at)
    values (p_alert, v_station_id, v_station_name, p_profile, v_target.full_name, 'otorgado', v_view, v_download, v_actor, coalesce(v_actor_name, 'Sin nombre'), now(), v_expires);
  end if;
  perform ra_log(p_alert, null, 'informe_acceso_otorgado', null, 'otorgado', null,
    jsonb_build_object('persona', v_target.full_name, 'permiso', p_mode, 'vence', v_expires), null);
  return jsonb_build_object('ok', true, 'expires_at', v_expires);
end;
$$;

-- Rechaza una solicitud pendiente.
create or replace function regional_alert_report_reject(p_request uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := ra_require_user();
  v_actor_name text;
  v_row regional_alert_report_access%rowtype;
begin
  select * into v_row from regional_alert_report_access where id = p_request for update;
  if v_row.id is null or not ra_authority_in_region(ra_alert_region(v_row.alert_id)) then
    raise exception 'Solo la Coordinación Regional o Informática resuelven las solicitudes.' using errcode = '42501';
  end if;
  if v_row.status <> 'pendiente' then
    raise exception 'La solicitud ya fue resuelta.';
  end if;
  if char_length(coalesce(p_reason, '')) > 500 then
    raise exception 'El motivo no puede superar los 500 caracteres.';
  end if;
  select full_name into v_actor_name from profiles where id = v_actor;
  update regional_alert_report_access set status = 'rechazado', decided_by = v_actor, decided_by_name = coalesce(v_actor_name, 'Sin nombre'), decided_at = now() where id = p_request;
  perform ra_log(v_row.alert_id, null, 'informe_acceso_rechazado', 'pendiente', 'rechazado', null, jsonb_build_object('persona', v_row.requested_by_name), p_reason);
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function regional_alert_report_view(uuid), regional_alert_report_download(uuid, text), regional_alert_my_history(),
  regional_alert_report_request_access(uuid, text), regional_alert_report_access_list(uuid), regional_alert_report_grant(uuid, uuid, text),
  regional_alert_report_reject(uuid, text) from public, anon;
grant execute on function regional_alert_report_view(uuid), regional_alert_report_download(uuid, text), regional_alert_my_history(),
  regional_alert_report_request_access(uuid, text), regional_alert_report_access_list(uuid), regional_alert_report_grant(uuid, uuid, text),
  regional_alert_report_reject(uuid, text) to authenticated;
