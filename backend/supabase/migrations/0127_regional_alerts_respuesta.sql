-- SIGER4 - Alertas Regionales: respuesta del cuartel, levantamiento y cierre (v1.21.0)
--
-- Cuarta parte del módulo: lo que pasa después de que el cuartel confirma la recepción.
--   * Ficha de recursos por unidad (móviles reales del cuartel, efectivos, equipamiento, responsable de la unidad). La
--     capacidad hídrica la copia el servidor del móvil: nadie la escribe. Una ficha enviada queda bloqueada; la Coordinación
--     la puede editar directo (con el antes y el después en la historia) o reabrirla.
--   * Roja: "Unidad desplazándose" (exige ficha completa) y "Retornó a su jurisdicción".
--   * Levantar rojas, levantar amarillas, levantar un cuartel y finalizar la convocatoria (queda archivada, no se borra).
--   * Contacto telefónico de la Coordinación con un cuartel que no respondió.
--
-- Es idempotente: se puede volver a correr.
set client_encoding = 'UTF8';

-- ============================================================
-- 1. Ficha de recursos
-- ============================================================

-- Qué le falta a la ficha para poder enviarse o salir (nulo si está completa): al menos una unidad, con efectivos y responsable.
create or replace function ra_sheet_problem(p_alert_station uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from regional_alert_units where alert_station_id = p_alert_station) then
    return 'Agregá al menos una unidad (un móvil) a la ficha.';
  end if;
  if exists (select 1 from regional_alert_units where alert_station_id = p_alert_station and personnel_count < 1) then
    return 'Cada unidad necesita al menos un efectivo.';
  end if;
  if exists (select 1 from regional_alert_units where alert_station_id = p_alert_station and char_length(btrim(responsible_name)) < 1) then
    return 'Cada unidad necesita un responsable.';
  end if;
  return null;
end;
$$;

-- Fotografía de la ficha para la historia (antes y después de un cambio).
create or replace function ra_sheet_snapshot(p_alert_station uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'movil', u.vehicle_label,
    'tipo', u.vehicle_type,
    'capacidad_hidrica_l', u.water_capacity_liters,
    'efectivos', u.personnel_count,
    'equipamiento', u.equipment,
    'responsable', u.responsible_name
  ) order by u.sort_order, u.created_at), '[]'::jsonb)
  from regional_alert_units u where u.alert_station_id = p_alert_station;
$$;

revoke all on function ra_sheet_problem(uuid), ra_sheet_snapshot(uuid) from public, anon, authenticated;

-- Móviles operativos del cuartel que se pueden poner en la ficha.
create or replace function regional_alert_station_vehicles(p_alert_station uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row regional_alert_stations%rowtype;
  v_region uuid;
begin
  perform ra_require_user();
  select * into v_row from regional_alert_stations where id = p_alert_station;
  v_region := ra_alert_region(v_row.alert_id);
  if v_row.id is null or not (ra_control_in_region(v_region) or ra_is_station_receiver(p_alert_station)) then
    raise exception 'No tenés acceso a este cuartel convocado.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', v.id,
      'internal_code', v.internal_code,
      'plate', v.plate,
      'vehicle_type', v.vehicle_type,
      'water_capacity_liters', v.water_capacity_liters,
      'crew_capacity', v.crew_capacity,
      'in_sheet', exists (select 1 from regional_alert_units u where u.alert_station_id = p_alert_station and u.vehicle_id = v.id)
    ) order by v.internal_code)
    from vehicles v
    where v.station_id = v_row.station_id and v.status = 'operativo'
  ), '[]'::jsonb);
end;
$$;

-- Guarda la ficha completa (reemplaza las unidades). p_units: [{vehicle_id, personnel_count, equipment, responsible_name}].
-- Quien recibe el aviso la edita mientras no la envíe; la Coordinación puede editarla siempre (queda en la historia y el cuartel
-- recibe el aviso). Si p_expected_version no coincide, otra persona la cambió antes: no se pisa.
create or replace function regional_alert_save_sheet(p_alert_station uuid, p_units jsonb, p_expected_version integer default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_alert_id uuid;
  v_alert regional_alerts%rowtype;
  v_row regional_alert_stations%rowtype;
  v_control boolean;
  v_item jsonb;
  v_vehicle vehicles%rowtype;
  v_seen uuid[] := '{}';
  v_order integer := 0;
  v_old jsonb;
  v_new jsonb;
  v_personnel integer;
  v_equipment text;
  v_responsible text;
  v_was_sent boolean;
  v_status text;
begin
  perform ra_require_user();
  select alert_id into v_alert_id from regional_alert_stations where id = p_alert_station;
  if v_alert_id is null then
    raise exception 'No tenés acceso a este cuartel convocado.' using errcode = '42501';
  end if;
  v_alert := ra_lock_alert(v_alert_id);
  select * into v_row from regional_alert_stations where id = p_alert_station for update;
  v_control := ra_control_in_region(v_alert.region_id);
  if not v_control and not ra_is_station_receiver(p_alert_station) then
    raise exception 'No tenés acceso a este cuartel convocado.' using errcode = '42501';
  end if;
  if v_alert.status in ('borrador', 'finalizada', 'archivada') or v_row.lifted_at is not null or v_row.state in ('levantada', 'retorno') then
    raise exception 'La alerta de este cuartel ya terminó: la ficha no se puede modificar.';
  end if;
  if not v_control then
    if v_row.state = 'desplazandose' then
      raise exception 'La unidad ya se desplaza: la ficha no se modifica.';
    end if;
    if v_row.sheet_status = 'enviada' then
      raise exception 'La ficha ya fue enviada y está bloqueada. Pedí a la Coordinación que la reabra.';
    end if;
    if v_row.state not in ('preparando', 'roja_recibida') then
      raise exception 'Primero confirmá la recepción de la alerta.';
    end if;
  end if;
  if p_expected_version is not null and p_expected_version <> v_row.sheet_version then
    raise exception 'La ficha cambió mientras la editabas. Volvé a abrirla para ver la última versión.';
  end if;
  if jsonb_typeof(p_units) is distinct from 'array' then
    raise exception 'Faltan las unidades de la ficha.';
  end if;
  if jsonb_array_length(p_units) > 30 then
    raise exception 'La ficha no puede tener más de 30 unidades.';
  end if;

  v_old := ra_sheet_snapshot(p_alert_station);
  v_was_sent := v_row.sheet_status = 'enviada';
  delete from regional_alert_units where alert_station_id = p_alert_station;
  for v_item in select * from jsonb_array_elements(p_units) loop
    select * into v_vehicle from vehicles where id = nullif(v_item ->> 'vehicle_id', '')::uuid and station_id = v_row.station_id;
    if v_vehicle.id is null then
      raise exception 'Elegí un móvil de este cuartel para cada unidad.';
    end if;
    if v_vehicle.status <> 'operativo' then
      raise exception 'El móvil % no está operativo.', v_vehicle.internal_code;
    end if;
    if v_vehicle.id = any (v_seen) then
      raise exception 'El móvil % está repetido en la ficha.', v_vehicle.internal_code;
    end if;
    v_seen := v_seen || v_vehicle.id;
    v_personnel := coalesce(nullif(v_item ->> 'personnel_count', '')::integer, 0);
    if v_personnel < 0 or v_personnel > 999 then
      raise exception 'La cantidad de efectivos tiene que estar entre 0 y 999.';
    end if;
    v_equipment := nullif(btrim(coalesce(v_item ->> 'equipment', '')), '');
    if char_length(coalesce(v_equipment, '')) > 600 then
      raise exception 'El equipamiento no puede superar los 600 caracteres.';
    end if;
    v_responsible := btrim(coalesce(v_item ->> 'responsible_name', ''));
    if char_length(v_responsible) > 120 then
      raise exception 'El nombre del responsable de la unidad no puede superar los 120 caracteres.';
    end if;
    v_order := v_order + 1;
    insert into regional_alert_units (alert_id, alert_station_id, sort_order, vehicle_id, vehicle_label, vehicle_type, water_capacity_liters, personnel_count, equipment, responsible_name)
    values (v_alert_id, p_alert_station, v_order, v_vehicle.id, v_vehicle.internal_code, v_vehicle.vehicle_type, v_vehicle.water_capacity_liters, v_personnel, v_equipment, v_responsible);
  end loop;
  v_new := ra_sheet_snapshot(p_alert_station);

  v_status := case
    when v_row.sheet_status = 'sin_ficha' then 'borrador'
    else v_row.sheet_status
  end;
  update regional_alert_stations set
    sheet_status = v_status,
    sheet_version = sheet_version + 1,
    updated_at = now(),
    version = version + 1
  where id = p_alert_station;

  if v_control and v_old is distinct from v_new then
    perform ra_log(v_alert_id, p_alert_station, 'ficha_modificada_coordinacion', v_row.sheet_status, v_status, v_old, v_new, null);
    perform ra_queue_notice(p_alert_station, 'ficha_modificada');
    perform regional_alerts_kick();
  end if;
  return jsonb_build_object('ok', true, 'sheet_version', v_row.sheet_version + 1, 'sheet_status', v_status,
    'totals', (ra_station_json(p_alert_station, false) -> 'totals'));
end;
$$;

-- Envía la ficha: queda bloqueada para el cuartel. Exige una unidad como mínimo, con efectivos y responsable.
create or replace function regional_alert_submit_sheet(p_alert_station uuid, p_expected_version integer default null)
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
  v_control boolean;
  v_problem text;
  v_new_state text;
  v_totals jsonb;
begin
  select alert_id into v_alert_id from regional_alert_stations where id = p_alert_station;
  if v_alert_id is null then
    raise exception 'No tenés acceso a este cuartel convocado.' using errcode = '42501';
  end if;
  v_alert := ra_lock_alert(v_alert_id);
  select * into v_row from regional_alert_stations where id = p_alert_station for update;
  v_control := ra_control_in_region(v_alert.region_id);
  if not v_control and not ra_is_station_receiver(p_alert_station) then
    raise exception 'No tenés acceso a este cuartel convocado.' using errcode = '42501';
  end if;
  if v_alert.status in ('borrador', 'finalizada', 'archivada') or v_row.lifted_at is not null or v_row.state in ('levantada', 'retorno') then
    raise exception 'La alerta de este cuartel ya terminó.';
  end if;
  if not v_control and v_row.state not in ('preparando', 'roja_recibida') then
    raise exception 'Primero confirmá la recepción de la alerta.';
  end if;
  if v_row.sheet_status = 'enviada' then
    return jsonb_build_object('ok', true, 'already', true, 'sheet_status', 'enviada');
  end if;
  if p_expected_version is not null and p_expected_version <> v_row.sheet_version then
    raise exception 'La ficha cambió mientras la editabas. Volvé a abrirla para ver la última versión.';
  end if;
  v_problem := ra_sheet_problem(p_alert_station);
  if v_problem is not null then
    raise exception '%', v_problem;
  end if;
  select full_name into v_actor_name from profiles where id = v_actor;
  v_new_state := case when v_row.level = 'amarilla' and v_row.state in ('preparando', 'recibida') then 'ficha_enviada' else v_row.state end;
  update regional_alert_stations set
    sheet_status = 'enviada',
    sheet_submitted_at = now(),
    sheet_submitted_by = v_actor,
    sheet_submitted_by_name = coalesce(v_actor_name, 'Sin nombre'),
    state = v_new_state,
    sheet_version = sheet_version + 1,
    updated_at = now(),
    version = version + 1
  where id = p_alert_station;
  v_totals := ra_station_json(p_alert_station, false) -> 'totals';
  perform ra_log(v_alert_id, p_alert_station, 'ficha_enviada', v_row.state, v_new_state, null, jsonb_build_object('totales', v_totals, 'unidades', ra_sheet_snapshot(p_alert_station)),
    case when v_control and not ra_is_station_receiver(p_alert_station) then 'Enviada por la Coordinación' end);
  return jsonb_build_object('ok', true, 'already', false, 'sheet_status', 'enviada', 'state', v_new_state, 'totals', v_totals);
end;
$$;

-- La Coordinación reabre una ficha enviada para que el cuartel la corrija. El cuartel recibe el aviso.
create or replace function regional_alert_reopen_sheet(p_alert_station uuid, p_reason text default null)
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
  v_new_state text;
begin
  select alert_id into v_alert_id from regional_alert_stations where id = p_alert_station;
  if v_alert_id is null then
    raise exception 'No tenés acceso a este cuartel convocado.' using errcode = '42501';
  end if;
  v_alert := ra_lock_alert(v_alert_id);
  if not ra_control_in_region(v_alert.region_id) then
    raise exception 'Solo quien opera la convocatoria puede reabrir una ficha.' using errcode = '42501';
  end if;
  select * into v_row from regional_alert_stations where id = p_alert_station for update;
  if v_alert.status in ('borrador', 'finalizada', 'archivada') or v_row.lifted_at is not null or v_row.state in ('levantada', 'retorno') then
    raise exception 'La alerta de este cuartel ya terminó.';
  end if;
  if v_row.state = 'desplazandose' then
    raise exception 'La unidad ya se desplaza: modificá la ficha directamente.';
  end if;
  if v_row.sheet_status <> 'enviada' then
    raise exception 'La ficha no está enviada.';
  end if;
  if char_length(coalesce(p_reason, '')) > 500 then
    raise exception 'El motivo no puede superar los 500 caracteres.';
  end if;
  v_new_state := case when v_row.state = 'ficha_enviada' then 'preparando' else v_row.state end;
  update regional_alert_stations set
    sheet_status = 'reabierta',
    sheet_reopened_at = now(),
    sheet_reopened_by = v_actor,
    state = v_new_state,
    sheet_version = sheet_version + 1,
    updated_at = now(),
    version = version + 1
  where id = p_alert_station;
  perform ra_log(v_alert_id, p_alert_station, 'ficha_reabierta', v_row.state, v_new_state, ra_sheet_snapshot(p_alert_station), null, nullif(btrim(coalesce(p_reason, '')), ''));
  perform ra_queue_notice(p_alert_station, 'ficha_reabierta');
  perform regional_alerts_kick();
  return jsonb_build_object('ok', true, 'state', v_new_state, 'sheet_status', 'reabierta');
end;
$$;

-- ============================================================
-- 2. Desplazamiento y retorno (alerta roja)
-- ============================================================

-- "Confirmar salida y marcar unidad desplazándose". Exige ficha completa; si todavía no estaba enviada, se envía con la salida.
create or replace function regional_alert_mark_moving(p_alert_station uuid, p_expected_version integer default null)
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
  v_problem text;
  v_totals jsonb;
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
  if v_row.state = 'desplazandose' then
    return jsonb_build_object('ok', true, 'already', true, 'state', 'desplazandose');
  end if;
  if v_row.level <> 'roja' or v_row.state <> 'roja_recibida' then
    raise exception 'Primero tenés que confirmar la alerta roja.';
  end if;
  if p_expected_version is not null and p_expected_version <> v_row.sheet_version then
    raise exception 'La ficha cambió mientras la editabas. Volvé a abrirla para ver la última versión.';
  end if;
  v_problem := ra_sheet_problem(p_alert_station);
  if v_problem is not null then
    raise exception 'Antes de salir completá la ficha. %', v_problem;
  end if;
  select full_name into v_actor_name from profiles where id = v_actor;
  update regional_alert_stations set
    state = 'desplazandose',
    deployed_at = now(),
    deployed_by = v_actor,
    sheet_status = 'enviada',
    sheet_submitted_at = coalesce(sheet_submitted_at, now()),
    sheet_submitted_by = coalesce(sheet_submitted_by, v_actor),
    sheet_submitted_by_name = coalesce(sheet_submitted_by_name, v_actor_name, 'Sin nombre'),
    sheet_version = case when sheet_status = 'enviada' then sheet_version else sheet_version + 1 end,
    updated_at = now(),
    version = version + 1
  where id = p_alert_station;
  v_totals := ra_station_json(p_alert_station, false) -> 'totals';
  perform ra_log(v_alert_id, p_alert_station, 'unidad_desplazandose', v_row.state, 'desplazandose', null,
    jsonb_build_object('totales', v_totals, 'unidades', ra_sheet_snapshot(p_alert_station), 'directa', v_row.direct_red), null);
  perform ra_queue_control_notice(v_alert_id, p_alert_station, 'movilizacion', v_actor, 'roja');
  perform ra_recompute_alert(v_alert_id);
  perform regional_alerts_kick();
  return jsonb_build_object('ok', true, 'already', false, 'state', 'desplazandose', 'totals', v_totals);
end;
$$;

-- "Retornó a su jurisdicción". Sirve también cuando la alerta ya se levantó y la unidad estaba en camino.
create or replace function regional_alert_confirm_return(p_alert_station uuid, p_note text default null)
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
  v_archived boolean;
begin
  select alert_id into v_alert_id from regional_alert_stations where id = p_alert_station;
  if v_alert_id is null or not ra_is_station_receiver(p_alert_station) then
    raise exception 'No sos receptor de este aviso.' using errcode = '42501';
  end if;
  v_alert := ra_lock_alert(v_alert_id);
  select * into v_row from regional_alert_stations where id = p_alert_station for update;
  if v_row.state = 'retorno' then
    return jsonb_build_object('ok', true, 'already', true, 'state', 'retorno');
  end if;
  if v_row.state <> 'desplazandose' then
    raise exception 'La unidad no figura como desplazándose.';
  end if;
  if char_length(coalesce(p_note, '')) > 500 then
    raise exception 'La nota no puede superar los 500 caracteres.';
  end if;
  select full_name into v_actor_name from profiles where id = v_actor;
  update regional_alert_stations set
    state = 'retorno',
    returned_at = now(),
    returned_by = v_actor,
    returned_by_name = coalesce(v_actor_name, 'Sin nombre'),
    return_note = nullif(btrim(coalesce(p_note, '')), ''),
    updated_at = now(),
    version = version + 1
  where id = p_alert_station;
  perform ra_log(v_alert_id, p_alert_station, 'unidad_retorno', 'desplazandose', 'retorno', null, jsonb_build_object('nota', p_note), null);
  perform ra_queue_control_notice(v_alert_id, p_alert_station, 'retorno', v_actor, v_row.level);
  perform ra_recompute_alert(v_alert_id);
  v_archived := ra_archive_if_done(v_alert_id);
  perform regional_alerts_kick();
  return jsonb_build_object('ok', true, 'already', false, 'state', 'retorno', 'archived', v_archived);
end;
$$;

-- ============================================================
-- 3. Levantar y finalizar
-- ============================================================

-- Levanta la alerta de un cuartel convocado. Una unidad en camino sigue "desplazándose" hasta que confirme el retorno.
-- p_total: la levanta una finalización de la convocatoria completa (el aviso lo dice).
create or replace function ra_lift_station(p_alert_station uuid, p_actor uuid, p_reason text, p_total boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row regional_alert_stations%rowtype;
  v_new_state text;
begin
  select * into v_row from regional_alert_stations where id = p_alert_station for update;
  if v_row.id is null or v_row.lifted_at is not null or v_row.state = 'levantada' then
    return false;
  end if;
  if v_row.state = 'retorno' then
    -- Ya volvió: queda constancia del levantamiento sin avisar de nuevo.
    update regional_alert_stations set lifted_at = now(), lifted_by = p_actor, lifted_level = level, lifted_reason = left(p_reason, 500), updated_at = now(), version = version + 1
     where id = p_alert_station;
    return true;
  end if;
  v_new_state := case when v_row.state = 'desplazandose' then 'desplazandose' else 'levantada' end;
  update regional_alert_stations set
    state = v_new_state,
    lifted_at = now(),
    lifted_by = p_actor,
    lifted_level = level,
    lifted_reason = left(p_reason, 500),
    next_notice_at = null,
    updated_at = now(),
    version = version + 1
  where id = p_alert_station;
  -- Nada de lo pendiente se manda después del levantamiento (los avisos que ya salieron los reemplaza el de levantamiento).
  update regional_alert_push_attempts
     set status = 'omitido', error_message = 'La alerta se levantó antes del envío'
   where alert_station_id = p_alert_station and status = 'pendiente' and kind in ('emision', 'repeticion', 'escalada', 'sin_respuesta', 'receptor_agregado', 'actualizacion', 'ficha_modificada', 'ficha_reabierta');
  perform ra_log(v_row.alert_id, p_alert_station, 'alerta_levantada', v_row.state, v_new_state, null,
    jsonb_build_object('nivel', v_row.level, 'en_camino', v_row.state = 'desplazandose'), p_reason);
  perform ra_queue_notice(p_alert_station, 'levantada', case when p_total then 'total' else v_row.level end);
  return true;
end;
$$;

revoke all on function ra_lift_station(uuid, uuid, text, boolean) from public, anon, authenticated;

-- Levanta las rojas, las amarillas o un cuartel puntual.
create or replace function regional_alert_lift(p_alert uuid, p_scope text, p_alert_station uuid default null, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := ra_require_user();
  v_alert regional_alerts%rowtype;
  v_station uuid;
  v_count integer := 0;
  v_event text;
begin
  if p_scope not in ('rojas', 'amarillas', 'cuartel') then
    raise exception 'Elegí qué levantar: las rojas, las amarillas o un cuartel.';
  end if;
  if char_length(coalesce(p_reason, '')) > 500 then
    raise exception 'El motivo no puede superar los 500 caracteres.';
  end if;
  v_alert := ra_lock_alert(p_alert);
  if not ra_control_in_region(v_alert.region_id) then
    raise exception 'No tenés permiso para operar esta convocatoria.' using errcode = '42501';
  end if;
  if v_alert.status in ('borrador', 'finalizada', 'archivada') then
    raise exception 'La convocatoria no está activa.';
  end if;
  if p_scope = 'cuartel' and p_alert_station is null then
    raise exception 'Elegí el cuartel.';
  end if;
  for v_station in
    select s.id from regional_alert_stations s
    where s.alert_id = p_alert and s.lifted_at is null and s.state not in ('levantada', 'retorno')
      and (
        (p_scope = 'rojas' and s.level = 'roja')
        or (p_scope = 'amarillas' and s.level = 'amarilla')
        or (p_scope = 'cuartel' and s.id = p_alert_station)
      )
    order by s.station_name, s.id
  loop
    if ra_lift_station(v_station, v_actor, p_reason, false) then
      v_count := v_count + 1;
    end if;
  end loop;
  if v_count = 0 then
    raise exception 'No hay alertas activas de ese tipo para levantar.';
  end if;
  v_event := case p_scope when 'rojas' then 'rojas_levantadas' when 'amarillas' then 'amarillas_levantadas' else 'cuartel_levantado' end;
  perform ra_log(p_alert, null, v_event, v_alert.status, null, null, jsonb_build_object('cuarteles', v_count), p_reason);
  perform ra_recompute_alert(p_alert);
  perform regional_alerts_kick();
  return jsonb_build_object('ok', true, 'lifted', v_count, 'status', (select status from regional_alerts where id = p_alert));
end;
$$;

-- "Finalizar convocatoria completa": levanta todo, avisa a todos los cuarteles y la cierra. No se borra nada. Las unidades en
-- camino siguen pendientes de retorno y la convocatoria se archiva sola cuando vuelve la última. Un borrador se descarta.
create or replace function regional_alert_finalize(p_alert uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := ra_require_user();
  v_alert regional_alerts%rowtype;
  v_station uuid;
  v_count integer := 0;
  v_pending integer;
  v_archived boolean;
begin
  if char_length(coalesce(p_reason, '')) > 500 then
    raise exception 'El motivo no puede superar los 500 caracteres.';
  end if;
  v_alert := ra_lock_alert(p_alert);
  if not ra_control_in_region(v_alert.region_id) then
    raise exception 'No tenés permiso para operar esta convocatoria.' using errcode = '42501';
  end if;
  if v_alert.status in ('finalizada', 'archivada') then
    raise exception 'La convocatoria ya está finalizada.';
  end if;
  if v_alert.status = 'borrador' then
    update regional_alerts set status = 'archivada', finalized_at = now(), finalized_by = v_actor, finalize_reason = nullif(btrim(coalesce(p_reason, '')), ''),
      archived_at = now(), updated_at = now(), version = version + 1 where id = p_alert;
    perform ra_log(p_alert, null, 'borrador_descartado', 'borrador', 'archivada', null, null, p_reason);
    return jsonb_build_object('ok', true, 'status', 'archivada', 'pending_returns', 0);
  end if;
  for v_station in select id from regional_alert_stations where alert_id = p_alert and lifted_at is null order by station_name, id loop
    if ra_lift_station(v_station, v_actor, p_reason, true) then
      v_count := v_count + 1;
    end if;
  end loop;
  update regional_alerts set status = 'finalizada', finalized_at = now(), finalized_by = v_actor, finalize_reason = nullif(btrim(coalesce(p_reason, '')), ''),
    updated_at = now(), version = version + 1 where id = p_alert;
  select count(*) into v_pending from regional_alert_stations where alert_id = p_alert and state = 'desplazandose';
  perform ra_log(p_alert, null, 'convocatoria_finalizada', v_alert.status, 'finalizada', null, jsonb_build_object('cuarteles_levantados', v_count, 'retornos_pendientes', v_pending), p_reason);
  v_archived := ra_archive_if_done(p_alert);
  perform regional_alerts_kick();
  return jsonb_build_object('ok', true, 'status', (select status from regional_alerts where id = p_alert), 'lifted', v_count, 'pending_returns', v_pending, 'archived', v_archived);
end;
$$;

-- ============================================================
-- 4. Contacto con un cuartel que no respondió
-- ============================================================

-- Registra un contacto de la Coordinación con el cuartel (llamada, WhatsApp u otro). Cualquier resultado resuelve la
-- advertencia de falta de respuesta; el resto de la gestión nunca estuvo bloqueado por ella.
create or replace function regional_alert_register_contact(
  p_alert_station uuid,
  p_channel text,
  p_outcome text,
  p_contact_person text default null,
  p_delegated_to text default null,
  p_notes text default null
)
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
begin
  select alert_id into v_alert_id from regional_alert_stations where id = p_alert_station;
  if v_alert_id is null then
    raise exception 'No tenés acceso a este cuartel convocado.' using errcode = '42501';
  end if;
  v_alert := ra_lock_alert(v_alert_id);
  if not ra_control_in_region(v_alert.region_id) then
    raise exception 'Solo quien opera la convocatoria registra contactos.' using errcode = '42501';
  end if;
  if v_alert.status = 'borrador' then
    raise exception 'La convocatoria todavía es un borrador.';
  end if;
  if coalesce(p_channel, 'llamada') not in ('llamada', 'whatsapp', 'otro') then
    raise exception 'El medio de contacto no es válido.';
  end if;
  if coalesce(p_outcome, '') not in ('respondido', 'sin_respuesta', 'delegado', 'otro') then
    raise exception 'Elegí el resultado del contacto.';
  end if;
  if p_outcome = 'delegado' and char_length(btrim(coalesce(p_delegated_to, ''))) = 0 then
    raise exception 'Indicá a quién se delegó.';
  end if;
  if p_outcome = 'otro' and char_length(btrim(coalesce(p_notes, ''))) = 0 then
    raise exception 'Explicá el resultado del contacto.';
  end if;
  if char_length(coalesce(p_notes, '')) > 1000 or char_length(coalesce(p_contact_person, '')) > 200 or char_length(coalesce(p_delegated_to, '')) > 200 then
    raise exception 'Alguno de los textos es demasiado largo.';
  end if;
  select * into v_row from regional_alert_stations where id = p_alert_station for update;
  select full_name into v_actor_name from profiles where id = v_actor;
  insert into regional_alert_contacts (alert_id, alert_station_id, channel, outcome, contact_person, delegated_to, notes, registered_by, registered_by_name)
  values (v_alert_id, p_alert_station, coalesce(p_channel, 'llamada'), p_outcome, nullif(btrim(coalesce(p_contact_person, '')), ''),
    nullif(btrim(coalesce(p_delegated_to, '')), ''), nullif(btrim(coalesce(p_notes, '')), ''), v_actor, coalesce(v_actor_name, 'Sin nombre'));
  update regional_alert_stations set pending_contact_since = null, updated_at = now(), version = version + 1 where id = p_alert_station;
  perform ra_log(v_alert_id, p_alert_station, 'contacto_registrado', v_row.state, v_row.state, null,
    jsonb_build_object('medio', coalesce(p_channel, 'llamada'), 'resultado', p_outcome, 'persona', p_contact_person, 'delegado_a', p_delegated_to), p_notes);
  return jsonb_build_object('ok', true, 'resolved', v_row.pending_contact_since is not null);
end;
$$;

revoke all on function regional_alert_station_vehicles(uuid), regional_alert_save_sheet(uuid, jsonb, integer), regional_alert_submit_sheet(uuid, integer),
  regional_alert_reopen_sheet(uuid, text), regional_alert_mark_moving(uuid, integer), regional_alert_confirm_return(uuid, text),
  regional_alert_lift(uuid, text, uuid, text), regional_alert_finalize(uuid, text),
  regional_alert_register_contact(uuid, text, text, text, text, text) from public, anon;
grant execute on function regional_alert_station_vehicles(uuid), regional_alert_save_sheet(uuid, jsonb, integer), regional_alert_submit_sheet(uuid, integer),
  regional_alert_reopen_sheet(uuid, text), regional_alert_mark_moving(uuid, integer), regional_alert_confirm_return(uuid, text),
  regional_alert_lift(uuid, text, uuid, text), regional_alert_finalize(uuid, text),
  regional_alert_register_contact(uuid, text, text, text, text, text) to authenticated;
