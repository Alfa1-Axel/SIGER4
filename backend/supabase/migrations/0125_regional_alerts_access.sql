-- SIGER4 - Alertas Regionales: acceso, configuración de receptores y lectura (v1.21.0)
--
-- Segunda parte del módulo (la primera es 0124, las operaciones están en 0126 a 0128 y el envío de avisos en 0129).
-- Acá van:
--   * funciones internas (quiénes operan una Regional, código visible de la convocatoria, armado de la ficha en JSON);
--   * qué ve cada persona (regional_alert_my_access) para mostrar o esconder el módulo;
--   * configuración: receptores por cuartel y delegados del Coordinador Regional;
--   * lectura de convocatorias para la consola de la Coordinación y para quien recibe el aviso.
--
-- Todas las funciones comprueban a mano quién llama (no confían en que la interfaz esconda un botón), corren con
-- search_path fijo y solo se le dan a authenticated; las internas (ra_*) no se le dan a nadie.
--
-- Es idempotente: se puede volver a correr.
set client_encoding = 'UTF8';

-- ============================================================
-- 1. Funciones internas
-- ============================================================

-- Falla si no hay una cuenta activa en la sesión; devuelve su perfil.
create or replace function ra_require_user()
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile uuid := current_profile_id();
begin
  if v_profile is null then
    raise exception 'Tenés que iniciar sesión con una cuenta activa.' using errcode = '42501';
  end if;
  return v_profile;
end;
$$;

-- Regionales de una persona cualquiera (la sesión no tiene que ser la suya): las de su perfil, sus alcances, su cuartel o su subsede.
create or replace function ra_profile_regions(p_profile uuid)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select us.region_id from user_scopes us where us.profile_id = p_profile and us.region_id is not null
  union
  select p.region_id from profiles p where p.id = p_profile and p.region_id is not null
  union
  select st.region_id from stations st
  where st.id in (
    select us.station_id from user_scopes us where us.profile_id = p_profile and us.station_id is not null
    union
    select p.station_id from profiles p where p.id = p_profile and p.station_id is not null
  )
  union
  select sb.region_id from subsedes sb
  where sb.id in (select us.subsede_id from user_scopes us where us.profile_id = p_profile and us.subsede_id is not null);
$$;

-- Quiénes operan convocatorias de una Regional: informatica_r4 (todas), y Coordinador Regional o delegado activo de esa Regional.
-- Son los destinatarios de los avisos a la Coordinación (falta de respuesta, movilización, retorno).
create or replace function ra_control_profiles(p_region uuid)
returns table (profile_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select p.id
  from profiles p
  where p.is_active
    and (
      exists (select 1 from user_roles ur where ur.profile_id = p.id and ur.role = 'informatica_r4')
      or (
        (
          exists (select 1 from user_roles ur where ur.profile_id = p.id and ur.role = 'coordinador_regional')
          or exists (select 1 from regional_alert_delegates d where d.profile_id = p.id and d.revoked_at is null)
        )
        and p_region is not null
        and p_region in (select ra_profile_regions(p.id))
      )
    );
$$;

-- Código visible de la convocatoria: AR-2026-0007 (real) o SIM-2026-0002 (simulacro), con numeración propia por año.
create or replace function ra_next_code(p_kind text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prefix text := case when p_kind = 'simulacro' then 'SIM' else 'AR' end;
  v_year text := to_char(now() - interval '3 hours', 'YYYY'); -- hora de Argentina (UTC-3, sin horario de verano)
  v_next integer;
begin
  perform pg_advisory_xact_lock(hashtext('regional_alert_code_' || v_prefix || v_year));
  select coalesce(max((substring(code from '-(\d+)$'))::integer), 0) + 1
    into v_next
  from regional_alerts
  where code like v_prefix || '-' || v_year || '-%';
  return v_prefix || '-' || v_year || '-' || lpad(v_next::text, 4, '0');
end;
$$;

-- Recursos de un cuartel convocado, en JSON (ficha, totales y quién recibió). p_control agrega teléfonos y contactos.
create or replace function ra_station_json(p_alert_station uuid, p_control boolean)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', s.id,
    'alert_id', s.alert_id,
    'station_id', s.station_id,
    'station_name', s.station_name,
    'level', s.level,
    'state', s.state,
    'direct_red', s.direct_red,
    'yellow_at', s.yellow_at,
    'red_at', s.red_at,
    'level_since', s.level_since,
    'responsible_profile_id', s.responsible_profile_id,
    'responsible_name', s.responsible_name,
    'responsible_at', s.responsible_at,
    'red_instructions', s.red_instructions,
    'red_reference_point', s.red_reference_point,
    'red_location_url', s.red_location_url,
    'red_latitude', s.red_latitude,
    'red_longitude', s.red_longitude,
    'notice_round', s.notice_round,
    'no_response_at', s.no_response_at,
    'pending_contact_since', s.pending_contact_since,
    'deployed_at', s.deployed_at,
    'returned_at', s.returned_at,
    'returned_by_name', s.returned_by_name,
    'return_note', s.return_note,
    'lifted_at', s.lifted_at,
    'lifted_level', s.lifted_level,
    'lifted_reason', s.lifted_reason,
    'sheet_status', s.sheet_status,
    'sheet_version', s.sheet_version,
    'sheet_submitted_at', s.sheet_submitted_at,
    'sheet_submitted_by_name', s.sheet_submitted_by_name,
    'version', s.version,
    'station_phone', case when p_control then st.phone end,
    'station_whatsapp', case when p_control then st.whatsapp_phone end,
    'receivers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'profile_id', r.profile_id,
        'name', r.profile_name,
        'outside_station', r.outside_station,
        'first_seen_at', r.first_seen_at,
        'phone', case when p_control then p.phone end,
        'is_me', r.profile_id is not null and r.profile_id = current_profile_id()
      ) order by r.profile_name)
      from regional_alert_receivers r
      left join profiles p on p.id = r.profile_id
      where r.alert_station_id = s.id and r.removed_at is null
    ), '[]'::jsonb),
    'units', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', u.id,
        'vehicle_id', u.vehicle_id,
        'vehicle_label', u.vehicle_label,
        'vehicle_type', u.vehicle_type,
        'water_capacity_liters', u.water_capacity_liters,
        'personnel_count', u.personnel_count,
        'equipment', u.equipment,
        'responsible_name', u.responsible_name
      ) order by u.sort_order, u.created_at)
      from regional_alert_units u where u.alert_station_id = s.id
    ), '[]'::jsonb),
    'totals', (
      select jsonb_build_object(
        'units', count(*),
        'personnel', coalesce(sum(u.personnel_count), 0),
        'water_liters', coalesce(sum(u.water_capacity_liters), 0),
        'equipment', coalesce(string_agg(u.vehicle_label || ': ' || btrim(u.equipment), ' | ' order by u.sort_order) filter (where btrim(coalesce(u.equipment, '')) <> ''), '')
      )
      from regional_alert_units u where u.alert_station_id = s.id
    ),
    'confirmations', coalesce((
      select jsonb_agg(jsonb_build_object('level', c.level, 'profile_name', c.profile_name, 'confirmed_at', c.confirmed_at) order by c.confirmed_at)
      from regional_alert_confirmations c where c.alert_station_id = s.id
    ), '[]'::jsonb),
    'contacts', case when p_control then coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', k.id,
        'channel', k.channel,
        'outcome', k.outcome,
        'contact_person', k.contact_person,
        'delegated_to', k.delegated_to,
        'notes', k.notes,
        'registered_by_name', k.registered_by_name,
        'created_at', k.created_at
      ) order by k.created_at)
      from regional_alert_contacts k where k.alert_station_id = s.id
    ), '[]'::jsonb) else '[]'::jsonb end
  )
  from regional_alert_stations s
  left join stations st on st.id = s.station_id
  where s.id = p_alert_station;
$$;

-- Datos de la convocatoria en JSON (lo que ve cualquiera que tenga acceso a ella).
create or replace function ra_alert_json(p_alert uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', a.id,
    'code', a.code,
    'kind', a.kind,
    'status', a.status,
    'region_id', a.region_id,
    'requesting_station_id', a.requesting_station_id,
    'requesting_station_name', a.requesting_station_name,
    'description', a.description,
    'collaboration_needed', a.collaboration_needed,
    'reference_point', a.reference_point,
    'latitude', a.latitude,
    'longitude', a.longitude,
    'location_url', a.location_url,
    'general_instructions', a.general_instructions,
    'created_by_name', a.created_by_name,
    'created_at', a.created_at,
    'issued_at', a.issued_at,
    'finalized_at', a.finalized_at,
    'finalize_reason', a.finalize_reason,
    'archived_at', a.archived_at,
    'version', a.version
  )
  from regional_alerts a where a.id = p_alert;
$$;

revoke all on function ra_require_user(), ra_profile_regions(uuid), ra_control_profiles(uuid), ra_next_code(text),
  ra_station_json(uuid, boolean), ra_alert_json(uuid) from public, anon, authenticated;

-- ============================================================
-- 2. Qué ve cada persona
-- ============================================================

create or replace function regional_alert_my_access()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile uuid := current_profile_id();
  v_is_receiver boolean;
  v_has_report boolean;
begin
  if v_profile is null then
    return jsonb_build_object('has_access', false, 'can_control', false, 'is_authority', false, 'is_informatica', false,
      'is_coordinator', false, 'is_delegate', false, 'is_receiver', false, 'has_report_access', false);
  end if;
  v_is_receiver := exists (
    select 1 from regional_alert_receivers r
    where r.profile_id = v_profile and r.removed_at is null and ra_is_alert_receiver(r.alert_id)
  );
  v_has_report := exists (
    select 1 from regional_alert_report_access x
    where x.requested_by = v_profile and x.status = 'otorgado' and x.expires_at > now()
  );
  return jsonb_build_object(
    'has_access', ra_can_control() or v_is_receiver or v_has_report,
    'can_control', ra_can_control(),
    'is_authority', ra_is_authority(),
    'is_informatica', is_super_admin(),
    'is_coordinator', ra_is_coordinator(),
    'is_delegate', ra_is_delegate(),
    'is_receiver', v_is_receiver,
    'has_report_access', v_has_report
  );
end;
$$;

comment on function regional_alert_my_access() is 'Qué puede hacer la sesión en Alertas Regionales. La interfaz lo usa para mostrar u ocultar el menú; el permiso real lo vuelve a comprobar cada función.';

-- ============================================================
-- 3. Configuración: receptores por cuartel
-- ============================================================

-- Cuarteles de la Regional de quien consulta, con sus receptores configurados y cuántos móviles operativos tienen.
create or replace function regional_alert_stations_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  perform ra_require_user();
  if not ra_can_control() then
    raise exception 'No tenés permiso para ver la configuración de Alertas Regionales.' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', st.id,
    'name', st.name,
    'code', st.code,
    'region_id', st.region_id,
    'phone', st.phone,
    'whatsapp_phone', st.whatsapp_phone,
    'status', st.status,
    'vehicles_ready', (select count(*) from vehicles v where v.station_id = st.id and v.status = 'operativo'),
    'receivers', coalesce((
      select jsonb_agg(jsonb_build_object('profile_id', r.profile_id, 'name', r.profile_name, 'outside_station', r.outside_station) order by r.profile_name)
      from regional_alert_station_receivers r where r.station_id = st.id
    ), '[]'::jsonb)
  ) order by st.name), '[]'::jsonb)
  into v_result
  from stations st
  where is_super_admin() or st.region_id in (select my_effective_region_ids());
  return v_result;
end;
$$;

-- Personas que se pueden elegir como receptoras de un cuartel: las del cuartel, quienes operan la Regional y las que ya
-- se cargaron como excepción.
create or replace function regional_alert_station_candidates(p_station uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_region uuid;
  v_result jsonb;
begin
  perform ra_require_user();
  select region_id into v_region from stations where id = p_station;
  if v_region is null then
    raise exception 'El cuartel no existe.' using errcode = '22023';
  end if;
  if not ra_control_in_region(v_region) then
    raise exception 'No tenés permiso para operar en esa Regional.' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(c order by c ->> 'full_name'), '[]'::jsonb)
  into v_result
  from (
    select jsonb_build_object(
      'profile_id', p.id,
      'full_name', p.full_name,
      'position', p.position,
      'rank', p.rank,
      'phone', p.phone,
      'in_station', ra_profile_in_station(p.id, p_station),
      'configured', exists (select 1 from regional_alert_station_receivers r where r.station_id = p_station and r.profile_id = p.id),
      'control', p.id in (select profile_id from ra_control_profiles(v_region))
    ) as c
    from profiles p
    where p.is_active
      and exists (select 1 from user_roles ur where ur.profile_id = p.id and ur.role <> 'invitado')
      and (
        ra_profile_in_station(p.id, p_station)
        or exists (select 1 from regional_alert_station_receivers r where r.station_id = p_station and r.profile_id = p.id)
        or p.id in (select profile_id from ra_control_profiles(v_region))
      )
  ) q;
  return v_result;
end;
$$;

-- Buscador de personas (para autorizar delegados o cargar un receptor que no es del cuartel). Solo la autoridad.
create or replace function regional_alert_profile_directory(p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_query text := btrim(coalesce(p_query, ''));
  v_result jsonb;
begin
  perform ra_require_user();
  if not ra_is_authority() then
    raise exception 'Solo la Coordinación Regional o Informática pueden buscar personas para el módulo.' using errcode = '42501';
  end if;
  if char_length(v_query) < 2 then
    return '[]'::jsonb;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'profile_id', p.id,
    'full_name', p.full_name,
    'position', p.position,
    'station_name', st.name,
    'phone', p.phone
  ) order by p.full_name), '[]'::jsonb)
  into v_result
  from (
    select * from profiles p0
    where p0.is_active
      and exists (select 1 from user_roles ur where ur.profile_id = p0.id and ur.role <> 'invitado')
      and (p0.full_name ilike '%' || replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') || '%')
      and (is_super_admin() or exists (select 1 from ra_profile_regions(p0.id) rg where rg in (select my_effective_region_ids())))
    order by p0.full_name
    limit 20
  ) p
  left join stations st on st.id = p.station_id;
  return v_result;
end;
$$;

-- Reemplaza los receptores configurados de un cuartel. Una persona que no es del cuartel entra solo como excepción de la
-- autoridad (queda marcada outside_station). Informa antes/después en la auditoría.
create or replace function regional_alert_set_station_receivers(p_station uuid, p_profiles uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := ra_require_user();
  v_station stations%rowtype;
  v_ids uuid[];
  v_id uuid;
  v_profile profiles%rowtype;
  v_old jsonb;
  v_new jsonb;
begin
  select * into v_station from stations where id = p_station;
  if v_station.id is null then
    raise exception 'El cuartel no existe.' using errcode = '22023';
  end if;
  if not ra_authority_in_region(v_station.region_id) then
    raise exception 'Solo la Coordinación Regional o Informática configuran los receptores de los cuarteles.' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct x), '{}') into v_ids from unnest(coalesce(p_profiles, '{}')) x where x is not null;
  if coalesce(array_length(v_ids, 1), 0) > 20 then
    raise exception 'Un cuartel no puede tener más de 20 receptores configurados.';
  end if;

  select coalesce(jsonb_agg(profile_name order by profile_name), '[]'::jsonb) into v_old from regional_alert_station_receivers where station_id = p_station;

  foreach v_id in array v_ids loop
    select * into v_profile from profiles where id = v_id;
    if v_profile.id is null or not v_profile.is_active then
      raise exception 'Una de las personas elegidas no existe o está inactiva.';
    end if;
    if not exists (select 1 from user_roles ur where ur.profile_id = v_id and ur.role <> 'invitado') then
      raise exception '% no tiene un rol que le permita recibir alertas.', v_profile.full_name;
    end if;
    insert into regional_alert_station_receivers (station_id, profile_id, profile_name, outside_station, added_by)
    values (p_station, v_id, v_profile.full_name, not ra_profile_in_station(v_id, p_station), v_actor)
    on conflict (station_id, profile_id) do update
      set profile_name = excluded.profile_name,
          outside_station = excluded.outside_station;
  end loop;
  delete from regional_alert_station_receivers where station_id = p_station and not (profile_id = any (v_ids));

  select coalesce(jsonb_agg(profile_name order by profile_name), '[]'::jsonb) into v_new from regional_alert_station_receivers where station_id = p_station;
  insert into regional_alert_events (alert_id, station_id, station_name, event_type, actor_profile_id, actor_name, old_value, new_value, detail)
  values (null, p_station, v_station.name, 'config_receptores', v_actor, (select full_name from profiles where id = v_actor), v_old, v_new, 'Receptores de ' || v_station.name);
  insert into audit_logs (actor_profile_id, action, table_name, record_id, old_value, new_value, reason, region_id, station_id)
  values (v_actor, 'regional_alert_config_receptores', 'regional_alert_config', p_station::text, jsonb_build_object('receptores', v_old), jsonb_build_object('cuartel', v_station.name, 'receptores', v_new), 'Receptores de ' || v_station.name, v_station.region_id, p_station);
  return jsonb_build_object('ok', true, 'receivers', v_new);
end;
$$;

-- ============================================================
-- 4. Delegados del Coordinador Regional
-- ============================================================

create or replace function regional_alert_list_delegates()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform ra_require_user();
  if not ra_can_control() then
    raise exception 'No tenés permiso para ver los delegados.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', d.id,
      'profile_id', d.profile_id,
      'name', coalesce(p.full_name, d.profile_name),
      'granted_at', d.granted_at,
      'granted_by_name', (select full_name from profiles g where g.id = d.granted_by),
      'note', d.note,
      'revoked_at', d.revoked_at,
      'revoked_by_name', (select full_name from profiles g where g.id = d.revoked_by),
      'active', d.revoked_at is null
    ) order by d.revoked_at is not null, d.granted_at desc)
    from regional_alert_delegates d
    left join profiles p on p.id = d.profile_id
    where ra_is_authority() or d.revoked_at is null
  ), '[]'::jsonb);
end;
$$;

-- Autoriza a una persona como delegada. Dura hasta que se revoque. Solo la autoridad.
create or replace function regional_alert_grant_delegate(p_profile uuid, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := ra_require_user();
  v_profile profiles%rowtype;
  v_id uuid;
begin
  if not ra_is_authority() then
    raise exception 'Solo la Coordinación Regional o Informática pueden autorizar delegados.' using errcode = '42501';
  end if;
  select * into v_profile from profiles where id = p_profile;
  if v_profile.id is null or not v_profile.is_active then
    raise exception 'La persona no existe o está inactiva.';
  end if;
  if exists (select 1 from user_roles ur where ur.profile_id = p_profile and ur.role in ('informatica_r4', 'coordinador_regional')) then
    raise exception '% ya tiene autoridad plena en el módulo; no necesita ser delegado.', v_profile.full_name;
  end if;
  if not is_super_admin() and not exists (select 1 from ra_profile_regions(p_profile) rg where rg in (select my_effective_region_ids())) then
    raise exception 'La persona no pertenece a tu Regional.' using errcode = '42501';
  end if;
  if exists (select 1 from regional_alert_delegates where profile_id = p_profile and revoked_at is null) then
    raise exception '% ya es delegado.', v_profile.full_name;
  end if;
  if char_length(coalesce(p_note, '')) > 300 then
    raise exception 'La nota no puede superar los 300 caracteres.';
  end if;
  insert into regional_alert_delegates (profile_id, profile_name, granted_by, note)
  values (p_profile, v_profile.full_name, v_actor, nullif(btrim(coalesce(p_note, '')), ''))
  returning id into v_id;
  perform ra_log(null, null, 'delegado_autorizado', null, 'activo', null, jsonb_build_object('delegado', v_profile.full_name, 'nota', p_note), 'Delegado autorizado: ' || v_profile.full_name);
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

create or replace function regional_alert_revoke_delegate(p_profile uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := ra_require_user();
  v_row regional_alert_delegates%rowtype;
begin
  if not ra_is_authority() then
    raise exception 'Solo la Coordinación Regional o Informática pueden revocar delegados.' using errcode = '42501';
  end if;
  select * into v_row from regional_alert_delegates where profile_id = p_profile and revoked_at is null for update;
  if v_row.id is null then
    raise exception 'La persona no es un delegado activo.';
  end if;
  update regional_alert_delegates set revoked_at = now(), revoked_by = v_actor where id = v_row.id;
  perform ra_log(null, null, 'delegado_revocado', 'activo', 'revocado', jsonb_build_object('delegado', v_row.profile_name), null, 'Delegado revocado: ' || v_row.profile_name);
  return jsonb_build_object('ok', true);
end;
$$;

-- ============================================================
-- 5. Lectura de convocatorias
-- ============================================================

-- Lista de convocatorias de la sesión. Quien opera ve todas las de su Regional; quien recibe, solo las suyas y solo su cuartel.
-- p_history = false: abiertas (incluidos borradores); true: finalizadas y archivadas.
create or replace function regional_alert_list(p_kind text default 'real', p_history boolean default false, p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_profile uuid := ra_require_user();
  v_control boolean := ra_can_control();
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_result jsonb;
begin
  if p_kind not in ('real', 'simulacro') then
    raise exception 'El tipo de convocatoria no es válido.' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(item order by (item ->> 'created_at') desc), '[]'::jsonb)
  into v_result
  from (
    select jsonb_build_object(
      'id', a.id,
      'code', a.code,
      'kind', a.kind,
      'status', a.status,
      'description', a.description,
      'requesting_station_name', a.requesting_station_name,
      'created_by_name', a.created_by_name,
      'created_at', a.created_at,
      'issued_at', a.issued_at,
      'finalized_at', a.finalized_at,
      'counts', case when v_control then (
        select jsonb_build_object(
          'amarilla', count(*) filter (where s.level = 'amarilla' and s.lifted_at is null and s.state <> 'retorno'),
          'roja', count(*) filter (where s.level = 'roja' and s.lifted_at is null and s.state <> 'retorno'),
          'pendientes', count(*) filter (where s.state in ('pendiente', 'sin_respuesta') and s.lifted_at is null),
          'sin_respuesta', count(*) filter (where s.state = 'sin_respuesta' and s.lifted_at is null),
          'desplazandose', count(*) filter (where s.state = 'desplazandose'),
          'retornaron', count(*) filter (where s.state = 'retorno'),
          'levantadas', count(*) filter (where s.lifted_at is not null),
          'total', count(*),
          'contactos_pendientes', count(*) filter (where s.pending_contact_since is not null)
        ) from regional_alert_stations s where s.alert_id = a.id
      ) end,
      'my_stations', case when not v_control then coalesce((
        select jsonb_agg(jsonb_build_object('id', s.id, 'station_name', s.station_name, 'level', s.level, 'state', s.state, 'lifted_at', s.lifted_at))
        from regional_alert_stations s where s.alert_id = a.id and ra_is_station_receiver(s.id)
      ), '[]'::jsonb) end
    ) as item
    from regional_alerts a
    where a.kind = p_kind
      and ((not p_history and a.status not in ('finalizada', 'archivada')) or (p_history and a.status in ('finalizada', 'archivada')))
      and (
        ra_control_in_region(a.region_id)
        or (not v_control and ra_is_alert_receiver(a.id))
      )
    order by a.created_at desc
    limit v_limit
  ) q;
  return v_result;
end;
$$;

-- Una convocatoria completa. Quien opera ve todos los cuarteles, receptores, contactos y totales; quien recibe, solo su cuartel.
create or replace function regional_alert_get(p_alert uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_region uuid;
  v_control boolean;
  v_stations jsonb;
begin
  perform ra_require_user();
  select region_id into v_region from regional_alerts where id = p_alert;
  if not found then
    raise exception 'No tenés acceso a esta convocatoria.' using errcode = '42501';
  end if;
  v_control := ra_control_in_region(v_region);
  if not v_control and not ra_is_alert_receiver(p_alert) then
    raise exception 'No tenés acceso a esta convocatoria.' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(ra_station_json(s.id, v_control) order by s.level desc, s.station_name), '[]'::jsonb)
  into v_stations
  from regional_alert_stations s
  where s.alert_id = p_alert and (v_control or ra_is_station_receiver(s.id));

  return jsonb_build_object(
    'alert', ra_alert_json(p_alert),
    'can_control', v_control,
    'stations', v_stations,
    'totals', case when v_control then (
      select jsonb_build_object(
        'units', count(u.id),
        'personnel', coalesce(sum(u.personnel_count), 0),
        'water_liters', coalesce(sum(u.water_capacity_liters), 0),
        'stations_with_sheet', (select count(*) from regional_alert_stations s2 where s2.alert_id = p_alert and s2.sheet_status = 'enviada')
      )
      from regional_alert_units u
      join regional_alert_stations s on s.id = u.alert_station_id
      where u.alert_id = p_alert and s.lifted_at is null and s.state <> 'retorno'
    ) end
  );
end;
$$;

-- Línea de tiempo (solo quien opera). Más antigua primero.
create or replace function regional_alert_events_list(p_alert uuid, p_limit integer default 500)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform ra_require_user();
  if not ra_control_in_region(ra_alert_region(p_alert)) then
    raise exception 'No tenés acceso a esta convocatoria.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', e.id,
      'event_type', e.event_type,
      'station_name', e.station_name,
      'actor_name', e.actor_name,
      'old_state', e.old_state,
      'new_state', e.new_state,
      'detail', e.detail,
      'created_at', e.created_at
    ) order by e.id)
    from (
      select * from regional_alert_events where alert_id = p_alert order by id limit least(greatest(coalesce(p_limit, 500), 1), 2000)
    ) e
  ), '[]'::jsonb);
end;
$$;

-- Lo que le toca resolver a la sesión como receptora: una fila por cuartel convocado. La interfaz lo consulta al abrir, al volver
-- de segundo plano, cada pocos segundos y cuando Realtime avisa un cambio; de acá sale la pantalla de alerta.
create or replace function regional_alert_my_active()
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
      'alert_station_id', s.id,
      'code', a.code,
      'kind', a.kind,
      'alert_status', a.status,
      'station_name', s.station_name,
      'level', s.level,
      'state', s.state,
      'direct_red', s.direct_red,
      'description', a.description,
      'collaboration_needed', a.collaboration_needed,
      'requesting_station_name', a.requesting_station_name,
      'reference_point', coalesce(s.red_reference_point, a.reference_point),
      'location_url', coalesce(s.red_location_url, a.location_url),
      'latitude', coalesce(s.red_latitude, a.latitude),
      'longitude', coalesce(s.red_longitude, a.longitude),
      'general_instructions', a.general_instructions,
      'red_instructions', s.red_instructions,
      'level_since', s.level_since,
      'issued_at', a.issued_at,
      'responsible_name', s.responsible_name,
      'sheet_status', s.sheet_status,
      'lifted_at', s.lifted_at,
      'lifted_level', s.lifted_level,
      'needs_confirmation', s.state in ('pendiente', 'sin_respuesta') and s.lifted_at is null and a.status not in ('finalizada', 'archivada'),
      'needs_return', s.state = 'desplazandose'
    ) order by (s.level = 'roja') desc, s.level_since)
    from regional_alert_receivers r
    join regional_alert_stations s on s.id = r.alert_station_id
    join regional_alerts a on a.id = r.alert_id
    where r.profile_id = v_profile
      and r.removed_at is null
      and ra_is_station_receiver(s.id)
  ), '[]'::jsonb);
end;
$$;

-- Registra que la persona abrió la alerta en SIGER4 (distinto de "se envió el push" y de "confirmó la recepción").
create or replace function regional_alert_mark_seen(p_alert_station uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile uuid := ra_require_user();
  v_alert uuid;
  v_updated integer;
begin
  select alert_id into v_alert from regional_alert_stations where id = p_alert_station;
  if v_alert is null or not ra_is_station_receiver(p_alert_station) then
    raise exception 'No sos receptor de este aviso.' using errcode = '42501';
  end if;
  update regional_alert_receivers
     set first_seen_at = now()
   where alert_station_id = p_alert_station and profile_id = v_profile and removed_at is null and first_seen_at is null;
  get diagnostics v_updated = row_count;
  if v_updated > 0 then
    perform ra_log(v_alert, p_alert_station, 'alerta_vista', null, null, null, null, 'Abrió la alerta en SIGER4');
  end if;
  return jsonb_build_object('ok', true, 'first_time', v_updated > 0);
end;
$$;

-- ============================================================
-- 6. Permisos de ejecución
-- ============================================================

revoke all on function regional_alert_my_access(), regional_alert_stations_overview(), regional_alert_station_candidates(uuid),
  regional_alert_profile_directory(text), regional_alert_set_station_receivers(uuid, uuid[]), regional_alert_list_delegates(),
  regional_alert_grant_delegate(uuid, text), regional_alert_revoke_delegate(uuid), regional_alert_list(text, boolean, integer),
  regional_alert_get(uuid), regional_alert_events_list(uuid, integer), regional_alert_my_active(), regional_alert_mark_seen(uuid)
  from public, anon;
grant execute on function regional_alert_my_access(), regional_alert_stations_overview(), regional_alert_station_candidates(uuid),
  regional_alert_profile_directory(text), regional_alert_set_station_receivers(uuid, uuid[]), regional_alert_list_delegates(),
  regional_alert_grant_delegate(uuid, text), regional_alert_revoke_delegate(uuid), regional_alert_list(text, boolean, integer),
  regional_alert_get(uuid), regional_alert_events_list(uuid, integer), regional_alert_my_active(), regional_alert_mark_seen(uuid)
  to authenticated;
