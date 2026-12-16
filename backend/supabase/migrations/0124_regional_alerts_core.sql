-- SIGER4 - Alertas Regionales: tablas, permisos y registro de eventos (v1.21.0)
--
-- Módulo "Alertas y Movilización Regional": la Coordinación Regional convoca a cuarteles en alerta amarilla (prepararse e
-- informar recursos) o roja (movilizarse). Esta migración crea el modelo y sus permisos; las operaciones están en 0125 a 0128
-- (funciones de la base) y el envío de avisos en 0129.
--
-- Reglas que esta migración fija:
--   * Ninguna persona escribe directo en estas tablas: no hay políticas de insert, update ni delete, y a authenticated solo se
--     le da select. Todo cambio pasa por las funciones de 0125 a 0128, que validan quién es, de qué cuartel, en qué estado
--     está la convocatoria y ponen la hora del servidor. Así nadie puede falsificar autoría, saltar un estado, editar una ficha
--     bloqueada, cambiar la capacidad hídrica ni agregarse como receptor.
--   * Autoridad: informatica_r4 (todo), Coordinador Regional (coordinador_regional, 0123) y delegados que el coordinador
--     autoriza hasta que los revoque. Ver ra_can_control() y ra_is_authority().
--   * Quien recibe una convocatoria ve esa convocatoria y SU cuartel; nunca otra convocatoria ni los recursos de otro cuartel.
--   * El historial (regional_alert_events) solo se agrega: la API no puede modificar ni borrar sus filas. Cada hecho importante
--     queda además en audit_logs (que lee solo informatica_r4).
--
-- Se pueden borrar a mano (como dueño de la base, desde el SQL Editor) los datos de prueba; desde la API, nunca.
--
-- Es idempotente: se puede volver a correr. No modifica datos existentes de otros módulos.
set client_encoding = 'UTF8';

-- ============================================================
-- 1. Delegados y receptores autorizados por cuartel
-- ============================================================

create table if not exists regional_alert_delegates (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references profiles(id) on delete cascade,
  profile_name text not null,
  granted_by uuid references profiles(id) on delete set null,
  granted_at timestamptz not null default now(),
  note text,
  revoked_at timestamptz,
  revoked_by uuid references profiles(id) on delete set null,
  constraint regional_alert_delegates_note_length check (note is null or char_length(note) <= 300)
);

comment on table regional_alert_delegates is 'Delegados del Coordinador Regional. La autorización dura hasta que el coordinador (o Informática) la revoca: revoked_at nulo = activo. Un delegado crea, administra y levanta convocatorias, pero no supera a informatica_r4 ni a la Coordinación: no configura receptores, no autoriza delegados, no otorga accesos a informes ni inicia simulacros.';

create unique index if not exists idx_regional_alert_delegates_active on regional_alert_delegates (profile_id) where revoked_at is null;

create table if not exists regional_alert_station_receivers (
  id uuid primary key default gen_random_uuid(),
  station_id uuid not null references stations(id) on delete cascade,
  profile_id uuid not null references profiles(id) on delete cascade,
  profile_name text not null,
  outside_station boolean not null default false,
  added_by uuid references profiles(id) on delete set null,
  added_at timestamptz not null default now(),
  unique (station_id, profile_id)
);

comment on table regional_alert_station_receivers is 'Receptores autorizados de cada cuartel: las personas a las que la Coordinación puede elegir al convocar. outside_station marca la excepción de una persona que no pertenece al cuartel (solo la puede cargar la autoridad).';

create index if not exists idx_regional_alert_station_receivers_profile on regional_alert_station_receivers (profile_id);

-- ============================================================
-- 2. Convocatorias, cuarteles convocados y receptores
-- ============================================================

create table if not exists regional_alerts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  kind text not null default 'real',
  status text not null default 'borrador',
  region_id uuid references regions(id) on delete set null,
  requesting_station_id uuid references stations(id) on delete set null,
  requesting_station_name text,
  description text not null,
  collaboration_needed text,
  reference_point text,
  latitude numeric(9,6),
  longitude numeric(9,6),
  location_url text,
  general_instructions text,
  created_by uuid references profiles(id) on delete set null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  issued_at timestamptz,
  issued_by uuid references profiles(id) on delete set null,
  finalized_at timestamptz,
  finalized_by uuid references profiles(id) on delete set null,
  finalize_reason text,
  archived_at timestamptz,
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  constraint regional_alerts_kind_check check (kind in ('real', 'simulacro')),
  constraint regional_alerts_status_check check (status in ('borrador', 'activa', 'movilizacion_parcial', 'rojas_levantadas', 'amarillas_levantadas', 'finalizada', 'archivada')),
  constraint regional_alerts_description_length check (char_length(btrim(description)) between 3 and 1000),
  constraint regional_alerts_collaboration_length check (collaboration_needed is null or char_length(collaboration_needed) <= 1000),
  constraint regional_alerts_reference_length check (reference_point is null or char_length(reference_point) <= 300),
  constraint regional_alerts_url_length check (location_url is null or char_length(location_url) <= 500),
  constraint regional_alerts_instructions_length check (general_instructions is null or char_length(general_instructions) <= 1500),
  constraint regional_alerts_finalize_reason_length check (finalize_reason is null or char_length(finalize_reason) <= 500),
  constraint regional_alerts_latitude_range check (latitude is null or latitude between -90 and 90),
  constraint regional_alerts_longitude_range check (longitude is null or longitude between -180 and 180),
  constraint regional_alerts_coordinates_pair check ((latitude is null) = (longitude is null))
);

comment on table regional_alerts is 'Convocatoria Regional: un pedido de colaboración entre cuarteles. kind distingue una emergencia real de un simulacro. code es el identificador visible (AR-2026-0007, SIM-2026-0002). Las convocatorias no se borran: finalizan y se archivan.';
comment on column regional_alerts.status is 'borrador, activa, movilizacion_parcial (hay unidades desplazándose), rojas_levantadas, amarillas_levantadas, finalizada, archivada. Lo calcula el servidor (ra_recompute_alert); nadie lo escribe directo.';

create index if not exists idx_regional_alerts_status on regional_alerts (status, created_at desc);
create index if not exists idx_regional_alerts_region on regional_alerts (region_id);

create table if not exists regional_alert_stations (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references regional_alerts(id) on delete cascade,
  station_id uuid references stations(id) on delete set null,
  station_name text not null,
  level text not null,
  state text not null default 'pendiente',
  direct_red boolean not null default false,
  yellow_at timestamptz,
  red_at timestamptz,
  level_since timestamptz not null default now(),
  responsible_profile_id uuid references profiles(id) on delete set null,
  responsible_name text,
  responsible_at timestamptz,
  red_instructions text,
  red_reference_point text,
  red_location_url text,
  red_latitude numeric(9,6),
  red_longitude numeric(9,6),
  notice_round integer not null default 0,
  next_notice_at timestamptz,
  no_response_at timestamptz,
  pending_contact_since timestamptz,
  deployed_at timestamptz,
  deployed_by uuid references profiles(id) on delete set null,
  returned_at timestamptz,
  returned_by uuid references profiles(id) on delete set null,
  returned_by_name text,
  return_note text,
  lifted_at timestamptz,
  lifted_by uuid references profiles(id) on delete set null,
  lifted_level text,
  lifted_reason text,
  sheet_status text not null default 'sin_ficha',
  sheet_version integer not null default 0,
  sheet_submitted_at timestamptz,
  sheet_submitted_by uuid references profiles(id) on delete set null,
  sheet_submitted_by_name text,
  sheet_reopened_at timestamptz,
  sheet_reopened_by uuid references profiles(id) on delete set null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (alert_id, station_id),
  constraint regional_alert_stations_level_check check (level in ('amarilla', 'roja')),
  constraint regional_alert_stations_state_check check (state in ('pendiente', 'recibida', 'preparando', 'ficha_enviada', 'sin_respuesta', 'levantada', 'roja_recibida', 'desplazandose', 'retorno')),
  constraint regional_alert_stations_level_state check (
    (level = 'amarilla' and state in ('pendiente', 'recibida', 'preparando', 'ficha_enviada', 'sin_respuesta', 'levantada'))
    or (level = 'roja' and state in ('pendiente', 'roja_recibida', 'desplazandose', 'retorno', 'sin_respuesta', 'levantada'))
  ),
  constraint regional_alert_stations_lifted_state check (
    (lifted_at is null and state <> 'levantada')
    or (lifted_at is not null and state in ('levantada', 'desplazandose', 'retorno'))
  ),
  constraint regional_alert_stations_sheet_status check (sheet_status in ('sin_ficha', 'borrador', 'enviada', 'reabierta')),
  constraint regional_alert_stations_instructions_length check (red_instructions is null or char_length(red_instructions) <= 1500),
  constraint regional_alert_stations_reference_length check (red_reference_point is null or char_length(red_reference_point) <= 300),
  constraint regional_alert_stations_url_length check (red_location_url is null or char_length(red_location_url) <= 500),
  constraint regional_alert_stations_reason_length check (lifted_reason is null or char_length(lifted_reason) <= 500),
  constraint regional_alert_stations_return_note_length check (return_note is null or char_length(return_note) <= 500),
  constraint regional_alert_stations_red_coordinates check ((red_latitude is null) = (red_longitude is null))
);

comment on table regional_alert_stations is 'Un cuartel convocado en una convocatoria: su nivel (amarilla o roja), su estado, quién respondió por él, su ficha de recursos (estado) y su ciclo de avisos. Una fila por (convocatoria, cuartel): una convocatoria nunca mezcla estados con otra.';
comment on column regional_alert_stations.state is 'Amarilla: pendiente, recibida, preparando, ficha_enviada, sin_respuesta, levantada. Roja: pendiente, roja_recibida, desplazandose, retorno, sin_respuesta, levantada. Una unidad desplazándose cuando se levanta la alerta sigue en desplazandose (con lifted_at) hasta que confirma el retorno.';
comment on column regional_alert_stations.pending_contact_since is 'Desde cuándo hay una falta de respuesta sin contacto telefónico registrado. Mientras no sea nulo, la advertencia sigue pendiente y visible para la Coordinación.';
comment on column regional_alert_stations.next_notice_at is 'Cuándo toca la próxima repetición del aviso (cada 60 segundos) mientras el cuartel no confirme. Nulo cuando no hay nada que repetir.';

create index if not exists idx_regional_alert_stations_alert on regional_alert_stations (alert_id);
create index if not exists idx_regional_alert_stations_station on regional_alert_stations (station_id);
create index if not exists idx_regional_alert_stations_due on regional_alert_stations (next_notice_at) where next_notice_at is not null;

create table if not exists regional_alert_receivers (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references regional_alerts(id) on delete cascade,
  alert_station_id uuid not null references regional_alert_stations(id) on delete cascade,
  profile_id uuid references profiles(id) on delete set null,
  profile_name text not null,
  outside_station boolean not null default false,
  added_by uuid references profiles(id) on delete set null,
  added_at timestamptz not null default now(),
  first_seen_at timestamptz,
  removed_at timestamptz,
  removed_by uuid references profiles(id) on delete set null
);

comment on table regional_alert_receivers is 'Quiénes reciben el aviso de un cuartel en una convocatoria. La convocatoria es del cuartel, no de la persona: todos reciben, el primero que confirma responde por el cuartel. first_seen_at es cuándo la persona abrió la alerta en SIGER4 (distinto de "push enviado" y de "confirmó").';

create unique index if not exists idx_regional_alert_receivers_active on regional_alert_receivers (alert_station_id, profile_id) where removed_at is null and profile_id is not null;
create index if not exists idx_regional_alert_receivers_profile on regional_alert_receivers (profile_id) where removed_at is null;
create index if not exists idx_regional_alert_receivers_alert on regional_alert_receivers (alert_id);

create table if not exists regional_alert_confirmations (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references regional_alerts(id) on delete cascade,
  alert_station_id uuid not null references regional_alert_stations(id) on delete cascade,
  level text not null,
  profile_id uuid references profiles(id) on delete set null,
  profile_name text not null,
  confirmed_at timestamptz not null default now(),
  constraint regional_alert_confirmations_level check (level in ('amarilla', 'roja')),
  unique (alert_station_id, level)
);

comment on table regional_alert_confirmations is 'Primera confirmación de recepción de cada cuartel en cada nivel. La restricción única (cuartel convocado, nivel) garantiza que dos personas que tocan el botón a la vez no dupliquen la respuesta: gana la primera.';

-- ============================================================
-- 3. Recursos por unidad, contactos y accesos a informes
-- ============================================================

create table if not exists regional_alert_units (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references regional_alerts(id) on delete cascade,
  alert_station_id uuid not null references regional_alert_stations(id) on delete cascade,
  sort_order integer not null default 0,
  vehicle_id uuid references vehicles(id) on delete set null,
  vehicle_label text not null,
  vehicle_type text,
  water_capacity_liters integer,
  personnel_count integer not null default 0,
  equipment text,
  responsible_name text not null default '',
  created_at timestamptz not null default now(),
  constraint regional_alert_units_personnel_range check (personnel_count between 0 and 999),
  constraint regional_alert_units_water_range check (water_capacity_liters is null or water_capacity_liters >= 0),
  constraint regional_alert_units_equipment_length check (equipment is null or char_length(equipment) <= 600),
  constraint regional_alert_units_responsible_length check (char_length(responsible_name) <= 120)
);

comment on table regional_alert_units is 'Ficha de recursos: una fila por unidad. El móvil sale de los móviles reales del cuartel y la capacidad hídrica la copia el servidor del móvil (nadie la escribe). Los totales se calculan, no se guardan.';

create unique index if not exists idx_regional_alert_units_vehicle on regional_alert_units (alert_station_id, vehicle_id) where vehicle_id is not null;
create index if not exists idx_regional_alert_units_station on regional_alert_units (alert_station_id, sort_order);

create table if not exists regional_alert_contacts (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references regional_alerts(id) on delete cascade,
  alert_station_id uuid not null references regional_alert_stations(id) on delete cascade,
  channel text not null default 'llamada',
  outcome text not null,
  contact_person text,
  delegated_to text,
  notes text,
  registered_by uuid references profiles(id) on delete set null,
  registered_by_name text not null,
  created_at timestamptz not null default now(),
  constraint regional_alert_contacts_channel check (channel in ('llamada', 'whatsapp', 'otro')),
  constraint regional_alert_contacts_outcome check (outcome in ('respondido', 'sin_respuesta', 'delegado', 'otro')),
  constraint regional_alert_contacts_delegated check (outcome <> 'delegado' or char_length(btrim(coalesce(delegated_to, ''))) > 0),
  constraint regional_alert_contacts_other check (outcome <> 'otro' or char_length(btrim(coalesce(notes, ''))) > 0),
  constraint regional_alert_contacts_length check (char_length(coalesce(notes, '')) <= 1000 and char_length(coalesce(contact_person, '')) <= 200 and char_length(coalesce(delegated_to, '')) <= 200)
);

comment on table regional_alert_contacts is 'Intentos de contacto telefónico de la Coordinación con un cuartel. Registrar uno es lo único que resuelve la advertencia de falta de respuesta.';

create index if not exists idx_regional_alert_contacts_station on regional_alert_contacts (alert_station_id, created_at);

create table if not exists regional_alert_report_access (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references regional_alerts(id) on delete cascade,
  station_id uuid references stations(id) on delete set null,
  station_name text,
  requested_by uuid references profiles(id) on delete set null,
  requested_by_name text not null,
  requested_at timestamptz not null default now(),
  request_note text,
  status text not null default 'pendiente',
  can_view boolean not null default false,
  can_download boolean not null default false,
  decided_by uuid references profiles(id) on delete set null,
  decided_by_name text,
  decided_at timestamptz,
  expires_at timestamptz,
  constraint regional_alert_report_access_status check (status in ('pendiente', 'otorgado', 'rechazado')),
  constraint regional_alert_report_access_granted check (status <> 'otorgado' or (expires_at is not null and (can_view or can_download))),
  constraint regional_alert_report_access_note_length check (request_note is null or char_length(request_note) <= 500)
);

comment on table regional_alert_report_access is 'Solicitudes y permisos temporales para ver o descargar el informe de una convocatoria. Un permiso otorgado dura 24 horas y vence solo: se considera vigente únicamente si status = otorgado y expires_at es futuro, sin tarea que lo apague.';

create unique index if not exists idx_regional_alert_report_access_pending on regional_alert_report_access (alert_id, requested_by) where status = 'pendiente';
create index if not exists idx_regional_alert_report_access_profile on regional_alert_report_access (requested_by, expires_at);

-- ============================================================
-- 4. Historial de eventos (solo se agrega) y avisos enviados
-- ============================================================

create table if not exists regional_alert_events (
  id bigint generated always as identity primary key,
  alert_id uuid references regional_alerts(id) on delete cascade,
  alert_station_id uuid references regional_alert_stations(id) on delete cascade,
  station_id uuid references stations(id) on delete set null,
  station_name text,
  event_type text not null,
  actor_profile_id uuid references profiles(id) on delete set null,
  actor_name text,
  old_state text,
  new_state text,
  old_value jsonb,
  new_value jsonb,
  detail text,
  created_at timestamptz not null default now(),
  constraint regional_alert_events_detail_length check (detail is null or char_length(detail) <= 1500)
);

comment on table regional_alert_events is 'Línea de tiempo de cada convocatoria (y de la configuración del módulo, sin convocatoria): quién hizo qué, cuándo (hora del servidor), sobre qué cuartel, estado anterior y nuevo, y los datos de antes y después. Solo se agrega: la API no puede modificarla ni borrarla.';

create index if not exists idx_regional_alert_events_alert on regional_alert_events (alert_id, created_at, id);

create table if not exists regional_alert_push_attempts (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references regional_alerts(id) on delete cascade,
  alert_station_id uuid references regional_alert_stations(id) on delete cascade,
  profile_id uuid references profiles(id) on delete set null,
  kind text not null,
  notice_round integer not null default 0,
  level text,
  status text not null default 'pendiente',
  ack_token text not null default replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  processed_at timestamptz,
  tries integer not null default 0,
  subscriptions_count integer,
  sent_count integer,
  http_status integer,
  error_message text,
  constraint regional_alert_push_attempts_kind check (kind in ('emision', 'repeticion', 'escalada', 'levantada', 'sin_respuesta', 'confirmada', 'ficha_modificada', 'ficha_reabierta', 'actualizacion', 'movilizacion', 'retorno', 'receptor_agregado')),
  constraint regional_alert_push_attempts_status check (status in ('pendiente', 'enviando', 'enviado', 'sin_dispositivos', 'fallido', 'omitido')),
  constraint regional_alert_push_attempts_error_length check (error_message is null or char_length(error_message) <= 500)
);

comment on table regional_alert_push_attempts is 'Cada aviso que el servidor intentó mandar, por persona. Distingue tres cosas que no son lo mismo: enviado al servicio push (status enviado), notificación procesada por el dispositivo (processed_at, lo informa el service worker) y recepción confirmada por una persona (regional_alert_confirmations). Nunca guarda claves, tokens de suscripción ni el texto del aviso. ack_token es de un solo uso para informar processed_at.';

create unique index if not exists idx_regional_alert_push_attempts_ack on regional_alert_push_attempts (ack_token);
-- Un mismo aviso (cuartel, ronda, persona, tipo) no se crea dos veces aunque dos procesos corran a la vez.
create unique index if not exists idx_regional_alert_push_attempts_once on regional_alert_push_attempts (alert_station_id, profile_id, kind, notice_round) where alert_station_id is not null and profile_id is not null and kind in ('emision', 'repeticion', 'escalada', 'sin_respuesta');
create index if not exists idx_regional_alert_push_attempts_pending on regional_alert_push_attempts (created_at) where status in ('pendiente', 'enviando');
create index if not exists idx_regional_alert_push_attempts_alert on regional_alert_push_attempts (alert_id, created_at);

-- ============================================================
-- 5. Funciones de autoridad (las usan las políticas y las operaciones)
-- ============================================================

-- Coordinador Regional: tiene el rol coordinador_regional y su cuenta está activa.
create or replace function ra_is_coordinator()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from user_roles ur
    where ur.profile_id = current_profile_id() and ur.role = 'coordinador_regional'
  );
$$;

-- Delegado en funciones: autorizado por el coordinador y no revocado, con la cuenta activa.
create or replace function ra_is_delegate()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from regional_alert_delegates d
    where d.profile_id = current_profile_id() and d.revoked_at is null
  );
$$;

-- Autoridad plena del módulo: informatica_r4 (rol máximo) o Coordinación Regional. Configura receptores, autoriza delegados,
-- otorga accesos a informes e inicia simulacros.
create or replace function ra_is_authority()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select is_super_admin() or ra_is_coordinator();
$$;

-- Puede operar convocatorias: la autoridad más los delegados activos.
create or replace function ra_can_control()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select is_super_admin() or ra_is_coordinator() or ra_is_delegate();
$$;

-- Regional de una convocatoria (sin pasar por RLS).
create or replace function ra_alert_region(p_alert uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select region_id from regional_alerts where id = p_alert;
$$;

-- Puede operar en esa Regional: informatica_r4 en cualquiera; la Coordinación y los delegados, en las suyas.
create or replace function ra_control_in_region(p_region uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select is_super_admin()
    or ((ra_is_coordinator() or ra_is_delegate()) and p_region is not null and p_region in (select my_effective_region_ids()));
$$;

create or replace function ra_authority_in_region(p_region uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select is_super_admin()
    or (ra_is_coordinator() and p_region is not null and p_region in (select my_effective_region_ids()));
$$;

-- La persona de la sesión es receptora de este cuartel convocado y la convocatoria todavía le corresponde ver: no es un borrador
-- y, una vez finalizada, la ve 24 horas (para leer el aviso de levantamiento) o mientras su unidad siga desplazada (para confirmar
-- el retorno). Pasado eso, el historial solo se consulta con un permiso de informe (regional_alert_report_access).
create or replace function ra_is_station_receiver(p_alert_station uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from regional_alert_receivers r
    join regional_alert_stations s on s.id = r.alert_station_id
    join regional_alerts a on a.id = r.alert_id
    where r.alert_station_id = p_alert_station
      and r.profile_id = current_profile_id()
      and r.removed_at is null
      and a.status <> 'borrador'
      and (a.finalized_at is null or a.finalized_at > now() - interval '24 hours' or s.state = 'desplazandose')
  );
$$;

create or replace function ra_is_alert_receiver(p_alert uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from regional_alert_receivers r
    join regional_alert_stations s on s.id = r.alert_station_id
    join regional_alerts a on a.id = r.alert_id
    where r.alert_id = p_alert
      and r.profile_id = current_profile_id()
      and r.removed_at is null
      and a.status <> 'borrador'
      and (a.finalized_at is null or a.finalized_at > now() - interval '24 hours' or s.state = 'desplazandose')
  );
$$;

-- La persona pertenece al cuartel: lo tiene en su perfil o en un alcance de cuartel.
create or replace function ra_profile_in_station(p_profile uuid, p_station uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from profiles p where p.id = p_profile and p.station_id = p_station)
      or exists (select 1 from user_scopes us where us.profile_id = p_profile and us.station_id = p_station);
$$;

comment on function ra_can_control() is 'informatica_r4, Coordinador Regional o delegado activo. Espejo en la interfaz: regional_alert_my_access().';

-- ============================================================
-- 6. Registro de eventos y auditoría
-- ============================================================

-- Registra un hecho en la línea de tiempo de la convocatoria y en la auditoría general (audit_logs, que lee solo
-- informatica_r4). Hora del servidor, persona de la sesión (nula si lo hace el sistema, por ejemplo el vencimiento de cinco
-- minutos). Nunca recibe secretos: solo estados y datos de la convocatoria.
create or replace function ra_log(
  p_alert uuid,
  p_alert_station uuid,
  p_type text,
  p_old_state text default null,
  p_new_state text default null,
  p_old jsonb default null,
  p_new jsonb default null,
  p_detail text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := current_profile_id();
  v_actor_name text;
  v_station uuid;
  v_station_name text;
  v_region uuid;
  v_subsede uuid;
  v_code text;
begin
  if v_actor is not null then
    select full_name into v_actor_name from profiles where id = v_actor;
  end if;
  if p_alert_station is not null then
    select s.station_id, s.station_name into v_station, v_station_name from regional_alert_stations s where s.id = p_alert_station;
  end if;
  if p_alert is not null then
    select a.region_id, a.code into v_region, v_code from regional_alerts a where a.id = p_alert;
  end if;
  if v_station is not null then
    select st.subsede_id into v_subsede from stations st where st.id = v_station;
  end if;

  insert into regional_alert_events (alert_id, alert_station_id, station_id, station_name, event_type, actor_profile_id, actor_name, old_state, new_state, old_value, new_value, detail)
  values (p_alert, p_alert_station, v_station, v_station_name, p_type, v_actor, coalesce(v_actor_name, 'Sistema'), p_old_state, p_new_state, p_old, p_new, left(p_detail, 1500));

  insert into audit_logs (actor_profile_id, action, table_name, record_id, old_value, new_value, reason, region_id, subsede_id, station_id)
  values (
    v_actor,
    'regional_alert_' || p_type,
    case when p_alert is null then 'regional_alert_config' else 'regional_alerts' end,
    coalesce(p_alert::text, p_alert_station::text, p_type),
    case when p_old_state is null and p_old is null then null else jsonb_build_object('estado', p_old_state, 'datos', p_old) end,
    jsonb_build_object('convocatoria', v_code, 'cuartel', v_station_name, 'estado', p_new_state, 'datos', p_new),
    left(p_detail, 500),
    v_region,
    v_subsede,
    v_station
  );
end;
$$;

revoke all on function ra_log(uuid, uuid, text, text, text, jsonb, jsonb, text) from public, anon, authenticated;

-- La historia solo se agrega: ni siquiera quien llegue por la API (incluida la clave de servicio) la puede cambiar o borrar.
-- Quien entra como dueño de la base (SQL Editor) no pasa por acá: es mantenimiento deliberado.
create or replace function ra_protect_history()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if session_user in ('authenticator', 'anon', 'authenticated', 'service_role') then
    raise exception 'El historial de Alertas Regionales no se puede modificar ni borrar.' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke all on function ra_protect_history() from public, anon, authenticated;

drop trigger if exists trg_regional_alert_events_protect on regional_alert_events;
create trigger trg_regional_alert_events_protect
  before update or delete on regional_alert_events
  for each row execute function ra_protect_history();

-- Una convocatoria no se borra desde la API: se finaliza y se archiva.
drop trigger if exists trg_regional_alerts_protect on regional_alerts;
create trigger trg_regional_alerts_protect
  before delete on regional_alerts
  for each row execute function ra_protect_history();

drop trigger if exists trg_regional_alert_confirmations_protect on regional_alert_confirmations;
create trigger trg_regional_alert_confirmations_protect
  before update or delete on regional_alert_confirmations
  for each row execute function ra_protect_history();

drop trigger if exists trg_regional_alert_contacts_protect on regional_alert_contacts;
create trigger trg_regional_alert_contacts_protect
  before update or delete on regional_alert_contacts
  for each row execute function ra_protect_history();

-- ============================================================
-- 7. RLS: lectura por alcance, ninguna escritura directa
-- ============================================================

alter table regional_alert_delegates enable row level security;
alter table regional_alert_station_receivers enable row level security;
alter table regional_alerts enable row level security;
alter table regional_alert_stations enable row level security;
alter table regional_alert_receivers enable row level security;
alter table regional_alert_confirmations enable row level security;
alter table regional_alert_units enable row level security;
alter table regional_alert_contacts enable row level security;
alter table regional_alert_report_access enable row level security;
alter table regional_alert_events enable row level security;
alter table regional_alert_push_attempts enable row level security;

revoke all on table regional_alert_delegates, regional_alert_station_receivers, regional_alerts, regional_alert_stations,
  regional_alert_receivers, regional_alert_confirmations, regional_alert_units, regional_alert_contacts,
  regional_alert_report_access, regional_alert_events, regional_alert_push_attempts from anon, authenticated;
grant select on table regional_alert_delegates, regional_alert_station_receivers, regional_alerts, regional_alert_stations,
  regional_alert_receivers, regional_alert_confirmations, regional_alert_units, regional_alert_contacts,
  regional_alert_report_access, regional_alert_events, regional_alert_push_attempts to authenticated;

-- Las políticas llaman a estas funciones con los permisos de quien consulta.
revoke all on function ra_is_coordinator(), ra_is_delegate(), ra_is_authority(), ra_can_control(), ra_alert_region(uuid),
  ra_control_in_region(uuid), ra_authority_in_region(uuid), ra_is_station_receiver(uuid), ra_is_alert_receiver(uuid),
  ra_profile_in_station(uuid, uuid) from public, anon;
grant execute on function ra_is_coordinator(), ra_is_delegate(), ra_is_authority(), ra_can_control(), ra_alert_region(uuid),
  ra_control_in_region(uuid), ra_authority_in_region(uuid), ra_is_station_receiver(uuid), ra_is_alert_receiver(uuid),
  ra_profile_in_station(uuid, uuid) to authenticated;

-- Delegados y receptores configurados: los ve la Coordinación y quien opera (necesita elegir receptores).
drop policy if exists "regional_alert_delegates_select" on regional_alert_delegates;
create policy "regional_alert_delegates_select" on regional_alert_delegates
  for select using (ra_can_control());

drop policy if exists "regional_alert_station_receivers_select" on regional_alert_station_receivers;
create policy "regional_alert_station_receivers_select" on regional_alert_station_receivers
  for select using (ra_can_control());

-- Convocatorias: quien opera en esa Regional, y quien es receptor de la convocatoria.
drop policy if exists "regional_alerts_select" on regional_alerts;
create policy "regional_alerts_select" on regional_alerts
  for select using (ra_control_in_region(region_id) or ra_is_alert_receiver(id));

-- Cuarteles convocados: quien opera ve todos; un receptor ve solo el suyo.
drop policy if exists "regional_alert_stations_select" on regional_alert_stations;
create policy "regional_alert_stations_select" on regional_alert_stations
  for select using (ra_control_in_region(ra_alert_region(alert_id)) or ra_is_station_receiver(id));

drop policy if exists "regional_alert_receivers_select" on regional_alert_receivers;
create policy "regional_alert_receivers_select" on regional_alert_receivers
  for select using (ra_control_in_region(ra_alert_region(alert_id)) or ra_is_station_receiver(alert_station_id));

drop policy if exists "regional_alert_confirmations_select" on regional_alert_confirmations;
create policy "regional_alert_confirmations_select" on regional_alert_confirmations
  for select using (ra_control_in_region(ra_alert_region(alert_id)) or ra_is_station_receiver(alert_station_id));

drop policy if exists "regional_alert_units_select" on regional_alert_units;
create policy "regional_alert_units_select" on regional_alert_units
  for select using (ra_control_in_region(ra_alert_region(alert_id)) or ra_is_station_receiver(alert_station_id));

-- Solo quien opera: contactos, historial y avisos enviados.
drop policy if exists "regional_alert_contacts_select" on regional_alert_contacts;
create policy "regional_alert_contacts_select" on regional_alert_contacts
  for select using (ra_control_in_region(ra_alert_region(alert_id)));

drop policy if exists "regional_alert_events_select" on regional_alert_events;
create policy "regional_alert_events_select" on regional_alert_events
  for select using (
    case when alert_id is null then ra_is_authority() else ra_control_in_region(ra_alert_region(alert_id)) end
  );

drop policy if exists "regional_alert_push_attempts_select" on regional_alert_push_attempts;
create policy "regional_alert_push_attempts_select" on regional_alert_push_attempts
  for select using (ra_control_in_region(ra_alert_region(alert_id)));

-- Accesos a informes: la autoridad ve todos; cada persona, los suyos.
drop policy if exists "regional_alert_report_access_select" on regional_alert_report_access;
create policy "regional_alert_report_access_select" on regional_alert_report_access
  for select using (ra_authority_in_region(ra_alert_region(alert_id)) or requested_by = current_profile_id());

-- ============================================================
-- 8. Tiempo real (la consola se actualiza sola)
-- ============================================================

-- La publicación existe en Supabase; una base local sin Realtime no la tiene y no hace falta.
do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array['regional_alerts', 'regional_alert_stations', 'regional_alert_receivers', 'regional_alert_contacts'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end;
$$;
