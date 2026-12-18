import { supabase } from '../supabaseClient'

// Alertas Regionales (migraciones 0123 a 0129). Todo pasa por funciones de la base (RPC): ninguna pantalla escribe directo en las
// tablas, y cada función vuelve a comprobar quién es, de qué cuartel y en qué estado está la convocatoria. Esta capa solo
// tipa los datos y llama; los mensajes de error de negocio ya vienen en español (describeSupabaseError los muestra tal cual).

export type AlertKind = 'real' | 'simulacro'
export type AlertStatus = 'borrador' | 'activa' | 'movilizacion_parcial' | 'rojas_levantadas' | 'amarillas_levantadas' | 'finalizada' | 'archivada'
export type AlertLevel = 'amarilla' | 'roja'
export type StationState = 'pendiente' | 'recibida' | 'preparando' | 'ficha_enviada' | 'sin_respuesta' | 'levantada' | 'roja_recibida' | 'desplazandose' | 'retorno'
export type SheetStatus = 'sin_ficha' | 'borrador' | 'enviada' | 'reabierta'

export interface RegionalAlertAccess {
  has_access: boolean
  can_control: boolean
  is_authority: boolean
  is_informatica: boolean
  is_coordinator: boolean
  is_delegate: boolean
  is_receiver: boolean
  has_report_access: boolean
}

export const NO_ALERT_ACCESS: RegionalAlertAccess = {
  has_access: false,
  can_control: false,
  is_authority: false,
  is_informatica: false,
  is_coordinator: false,
  is_delegate: false,
  is_receiver: false,
  has_report_access: false,
}

// Lo que la persona tiene que atender ahora (receptor): confirmar la recepción o confirmar el retorno.
export interface ActiveAlertItem {
  alert_id: string
  alert_station_id: string
  code: string
  kind: AlertKind
  alert_status: AlertStatus
  station_name: string
  level: AlertLevel
  state: StationState
  direct_red: boolean
  description: string
  collaboration_needed: string | null
  requesting_station_name: string | null
  reference_point: string | null
  location_url: string | null
  latitude: number | null
  longitude: number | null
  general_instructions: string | null
  red_instructions: string | null
  level_since: string
  issued_at: string | null
  responsible_name: string | null
  sheet_status: SheetStatus
  lifted_at: string | null
  lifted_level: string | null
  needs_confirmation: boolean
  needs_return: boolean
}

export interface AlertSummaryCounts {
  amarilla: number
  roja: number
  pendientes: number
  sin_respuesta: number
  desplazandose: number
  retornaron: number
  levantadas: number
  total: number
  contactos_pendientes: number
}

export interface AlertListItem {
  id: string
  code: string
  kind: AlertKind
  status: AlertStatus
  description: string
  requesting_station_name: string | null
  created_by_name: string
  created_at: string
  issued_at: string | null
  finalized_at: string | null
  counts: AlertSummaryCounts | null
  my_stations: Array<{ id: string; station_name: string; level: AlertLevel; state: StationState; lifted_at: string | null }> | null
}

export interface AlertData {
  id: string
  code: string
  kind: AlertKind
  status: AlertStatus
  region_id: string
  requesting_station_id: string | null
  requesting_station_name: string | null
  description: string
  collaboration_needed: string | null
  reference_point: string | null
  latitude: number | null
  longitude: number | null
  location_url: string | null
  general_instructions: string | null
  created_by_name: string
  created_at: string
  issued_at: string | null
  finalized_at: string | null
  finalize_reason: string | null
  archived_at: string | null
  version: number
}

export interface AlertReceiver {
  id: string
  profile_id: string | null
  name: string
  outside_station: boolean
  first_seen_at: string | null
  phone: string | null
  is_me: boolean
}

export interface AlertUnit {
  id: string
  vehicle_id: string
  vehicle_label: string
  vehicle_type: string | null
  water_capacity_liters: number | null
  personnel_count: number
  equipment: string | null
  responsible_name: string
}

export interface AlertContact {
  id: string
  channel: 'llamada' | 'whatsapp' | 'otro'
  outcome: 'respondido' | 'sin_respuesta' | 'delegado' | 'otro'
  contact_person: string | null
  delegated_to: string | null
  notes: string | null
  registered_by_name: string
  created_at: string
}

export interface AlertStation {
  id: string
  alert_id: string
  station_id: string | null
  station_name: string
  level: AlertLevel
  state: StationState
  direct_red: boolean
  yellow_at: string | null
  red_at: string | null
  level_since: string
  responsible_profile_id: string | null
  responsible_name: string | null
  responsible_at: string | null
  red_instructions: string | null
  red_reference_point: string | null
  red_location_url: string | null
  red_latitude: number | null
  red_longitude: number | null
  notice_round: number
  no_response_at: string | null
  pending_contact_since: string | null
  deployed_at: string | null
  returned_at: string | null
  returned_by_name: string | null
  return_note: string | null
  lifted_at: string | null
  lifted_level: string | null
  lifted_reason: string | null
  sheet_status: SheetStatus
  sheet_version: number
  sheet_submitted_at: string | null
  sheet_submitted_by_name: string | null
  version: number
  station_phone: string | null
  station_whatsapp: string | null
  receivers: AlertReceiver[]
  units: AlertUnit[]
  totals: { units: number; personnel: number; water_liters: number; equipment: string }
  confirmations: Array<{ level: AlertLevel; profile_name: string; confirmed_at: string }>
  contacts: AlertContact[]
}

export interface AlertDetail {
  alert: AlertData
  can_control: boolean
  stations: AlertStation[]
  totals: { units: number; personnel: number; water_liters: number; stations_with_sheet: number } | null
}

export interface AlertEvent {
  // El informe no trae el número de cada movimiento: solo la lista de la consola.
  id?: number | string
  event_type: string
  station_name: string | null
  actor_name: string | null
  old_state: string | null
  new_state: string | null
  detail: string | null
  created_at: string
}

export interface ConfiguredReceiver {
  profile_id: string | null
  name: string
  outside_station: boolean
}

export interface StationOverview {
  id: string
  name: string
  code: string | null
  region_id: string
  phone: string | null
  whatsapp_phone: string | null
  status: string | null
  vehicles_ready: number
  receivers: ConfiguredReceiver[]
}

export interface ReceiverCandidate {
  profile_id: string
  full_name: string
  position: string | null
  rank: string | null
  phone: string | null
  in_station: boolean
  configured: boolean
  control: boolean
}

export interface DirectoryPerson {
  profile_id: string
  full_name: string
  position: string | null
  station_name: string | null
  phone: string | null
}

export interface DelegateRow {
  id: string
  profile_id: string
  name: string
  granted_at: string
  granted_by_name: string | null
  note: string | null
  revoked_at: string | null
  revoked_by_name: string | null
  active: boolean
}

export interface StationVehicle {
  id: string
  internal_code: string
  plate: string | null
  vehicle_type: string | null
  water_capacity_liters: number | null
  crew_capacity: number | null
  in_sheet: boolean
}

export interface SheetUnitInput {
  vehicle_id: string
  personnel_count: number
  equipment: string
  responsible_name: string
}

export interface CreateStationInput {
  station_id: string
  level: AlertLevel
  receivers?: string[]
  red_instructions?: string
  all_members?: boolean
}

export interface CreateAlertInput {
  kind: AlertKind
  description: string
  requesting_station_id?: string | null
  requesting_station_name?: string | null
  collaboration_needed?: string
  reference_point?: string
  latitude?: number | null
  longitude?: number | null
  location_url?: string
  general_instructions?: string
  stations: CreateStationInput[]
}

export interface EscalateItem {
  alert_station_id: string
  red_instructions?: string
  red_reference_point?: string
  red_location_url?: string
  red_latitude?: number | null
  red_longitude?: number | null
  receivers?: string[]
}

export interface ContactInput {
  channel: 'llamada' | 'whatsapp' | 'otro'
  outcome: 'respondido' | 'sin_respuesta' | 'delegado' | 'otro'
  contact_person?: string
  delegated_to?: string
  notes?: string
}

export interface ReportStation extends Omit<AlertStation, 'station_phone' | 'station_whatsapp'> {
  yellow_response_seconds: number | null
  red_response_seconds: number | null
  notices: { sent: number; processed: number; failed: number; total: number }
}

export interface AlertReport {
  alert: AlertData
  generated_at: string
  stations: ReportStation[]
  totals: Record<string, number>
  timeline: AlertEvent[]
}

export interface ReportAccessInfo {
  status: 'pendiente' | 'otorgado' | 'rechazado'
  can_view: boolean
  can_download: boolean
  expires_at: string | null
  requested_at: string
}

export interface MyHistoryItem {
  alert_id: string
  code: string
  kind: AlertKind
  status: AlertStatus
  description: string
  finalized_at: string | null
  station_name: string | null
  can_view: boolean
  can_download: boolean
  access: ReportAccessInfo | null
}

export interface ReportAccessRow {
  id: string
  alert_id: string
  alert_code: string
  alert_kind: AlertKind
  station_name: string | null
  requested_by: string
  requested_by_name: string
  requested_at: string
  request_note: string | null
  status: 'pendiente' | 'otorgado' | 'rechazado'
  can_view: boolean
  can_download: boolean
  decided_by_name: string | null
  decided_at: string | null
  expires_at: string | null
  active: boolean
}

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw error
  return data as T
}

// Tiempo máximo de una consulta de lectura. Una consulta normal tarda décimas de segundo; si la conexión se cortó mientras la
// aplicación estaba en segundo plano, el pedido puede quedar colgado sin error. Pasado este tiempo se corta y se cuenta como falla
// (la consulta siguiente vale por sí sola). Solo para lecturas: una escritura cortada a mitad no se sabría si llegó o no.
export const ALERT_READ_TIMEOUT_MS = 15_000

export class AlertRequestTimeout extends Error {
  constructor() {
    super('La consulta tardó demasiado y se cortó.')
    this.name = 'AlertRequestTimeout'
  }
}

async function callRead<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), ALERT_READ_TIMEOUT_MS)
  try {
    const { data, error } = await supabase.rpc(fn, args).abortSignal(controller.signal)
    if (controller.signal.aborted) throw new AlertRequestTimeout()
    if (error) throw error
    return data as T
  } catch (err) {
    if (controller.signal.aborted && !(err instanceof AlertRequestTimeout)) throw new AlertRequestTimeout()
    throw err
  } finally {
    window.clearTimeout(timer)
  }
}

// ---- Qué ve cada persona ----
export const fetchAlertAccess = () => callRead<RegionalAlertAccess>('regional_alert_my_access')
export const fetchMyActiveAlerts = async () => (await callRead<ActiveAlertItem[] | null>('regional_alert_my_active')) ?? []
export const markAlertSeen = (alertStationId: string) => call<{ ok: boolean; first_time: boolean }>('regional_alert_mark_seen', { p_alert_station: alertStationId })
export const fetchAlerts = async (kind: AlertKind, history: boolean, limit = 50) =>
  (await callRead<AlertListItem[] | null>('regional_alert_list', { p_kind: kind, p_history: history, p_limit: limit })) ?? []
export const fetchAlert = (alertId: string) => call<AlertDetail>('regional_alert_get', { p_alert: alertId })
export const fetchAlertEvents = async (alertId: string) => (await call<AlertEvent[] | null>('regional_alert_events_list', { p_alert: alertId })) ?? []

// ---- Configuración ----
export const fetchStationsOverview = async () => (await call<StationOverview[] | null>('regional_alert_stations_overview')) ?? []
export const fetchReceiverCandidates = async (stationId: string) => (await call<ReceiverCandidate[] | null>('regional_alert_station_candidates', { p_station: stationId })) ?? []
export const searchDirectory = async (query: string) => (await call<DirectoryPerson[] | null>('regional_alert_profile_directory', { p_query: query })) ?? []
export const setStationReceivers = (stationId: string, profileIds: string[]) =>
  call<{ ok: boolean }>('regional_alert_set_station_receivers', { p_station: stationId, p_profiles: profileIds })
export const fetchDelegates = async () => (await call<DelegateRow[] | null>('regional_alert_list_delegates')) ?? []
export const grantDelegate = (profileId: string, note?: string) => call<{ ok: boolean }>('regional_alert_grant_delegate', { p_profile: profileId, p_note: note?.trim() || null })
export const revokeDelegate = (profileId: string) => call<{ ok: boolean }>('regional_alert_revoke_delegate', { p_profile: profileId })

// ---- Convocatorias ----
export const createAlert = (input: CreateAlertInput, issue: boolean) =>
  call<{ id: string; code: string; status: AlertStatus }>('regional_alert_create', { p_payload: input, p_issue: issue })
export const issueAlert = (alertId: string) => call<{ id: string; status: AlertStatus }>('regional_alert_issue', { p_alert: alertId })
export const updateAlert = (alertId: string, payload: Partial<CreateAlertInput>, expectedVersion: number) =>
  call<{ ok: boolean; changed: boolean; version: number }>('regional_alert_update', { p_alert: alertId, p_payload: payload, p_expected_version: expectedVersion })
export const addAlertStations = (alertId: string, stations: CreateStationInput[]) => call<{ ok: boolean; added: number }>('regional_alert_add_stations', { p_alert: alertId, p_stations: stations })
export const removeAlertStation = (alertStationId: string) => call<{ ok: boolean }>('regional_alert_remove_station', { p_alert_station: alertStationId })
export const setAlertReceivers = (alertStationId: string, profileIds: string[]) =>
  call<{ ok: boolean; added: number }>('regional_alert_set_receivers', { p_alert_station: alertStationId, p_profiles: profileIds })
export const escalateToRed = (alertId: string, items: EscalateItem[]) => call<{ ok: boolean; escalated: number }>('regional_alert_escalate', { p_alert: alertId, p_items: items })
export const liftAlert = (alertId: string, scope: 'rojas' | 'amarillas' | 'cuartel', alertStationId?: string, reason?: string) =>
  call<{ ok: boolean; lifted: number; status: AlertStatus }>('regional_alert_lift', { p_alert: alertId, p_scope: scope, p_alert_station: alertStationId ?? null, p_reason: reason?.trim() || null })
export const finalizeAlert = (alertId: string, reason?: string) =>
  call<{ ok: boolean; status: AlertStatus; lifted: number; pending_returns: number; archived: boolean }>('regional_alert_finalize', { p_alert: alertId, p_reason: reason?.trim() || null })
export const registerContact = (alertStationId: string, input: ContactInput) =>
  call<{ ok: boolean; resolved: boolean }>('regional_alert_register_contact', {
    p_alert_station: alertStationId,
    p_channel: input.channel,
    p_outcome: input.outcome,
    p_contact_person: input.contact_person?.trim() || null,
    p_delegated_to: input.delegated_to?.trim() || null,
    p_notes: input.notes?.trim() || null,
  })

// ---- Respuesta del cuartel ----
export const acknowledgeAlert = (alertStationId: string) =>
  call<{ ok: boolean; already: boolean; state: StationState; level: AlertLevel; responsible_name: string | null; by_me: boolean }>('regional_alert_acknowledge', { p_alert_station: alertStationId })
export const fetchStationVehicles = async (alertStationId: string) => (await call<StationVehicle[] | null>('regional_alert_station_vehicles', { p_alert_station: alertStationId })) ?? []
export const saveSheet = (alertStationId: string, units: SheetUnitInput[], expectedVersion?: number | null) =>
  call<{ ok: boolean; sheet_version: number; sheet_status: SheetStatus }>('regional_alert_save_sheet', { p_alert_station: alertStationId, p_units: units, p_expected_version: expectedVersion ?? null })
export const submitSheet = (alertStationId: string, expectedVersion?: number | null) =>
  call<{ ok: boolean; already: boolean; sheet_status: SheetStatus; state: StationState }>('regional_alert_submit_sheet', { p_alert_station: alertStationId, p_expected_version: expectedVersion ?? null })
export const reopenSheet = (alertStationId: string, reason?: string) => call<{ ok: boolean; state: StationState }>('regional_alert_reopen_sheet', { p_alert_station: alertStationId, p_reason: reason?.trim() || null })
export const markMoving = (alertStationId: string, expectedVersion?: number | null) =>
  call<{ ok: boolean; already: boolean; state: StationState }>('regional_alert_mark_moving', { p_alert_station: alertStationId, p_expected_version: expectedVersion ?? null })
export const confirmReturn = (alertStationId: string, note?: string) =>
  call<{ ok: boolean; already: boolean; state: StationState; archived: boolean }>('regional_alert_confirm_return', { p_alert_station: alertStationId, p_note: note?.trim() || null })

// ---- Informes y acceso ----
export const fetchReport = (alertId: string) => call<AlertReport>('regional_alert_report_view', { p_alert: alertId })
export const downloadReport = (alertId: string, format: 'pdf' | 'csv') => call<AlertReport>('regional_alert_report_download', { p_alert: alertId, p_format: format })
export const fetchMyHistory = async () => (await call<MyHistoryItem[] | null>('regional_alert_my_history')) ?? []
export const requestReportAccess = (alertId: string, note?: string) => call<{ ok: boolean }>('regional_alert_report_request_access', { p_alert: alertId, p_note: note?.trim() || null })
export const fetchReportAccessList = async (alertId?: string) => (await call<ReportAccessRow[] | null>('regional_alert_report_access_list', { p_alert: alertId ?? null })) ?? []
export const grantReportAccess = (alertId: string, profileId: string, mode: 'ver' | 'descargar' | 'ambos') =>
  call<{ ok: boolean; expires_at: string }>('regional_alert_report_grant', { p_alert: alertId, p_profile: profileId, p_mode: mode })
export const rejectReportAccess = (requestId: string, reason?: string) => call<{ ok: boolean }>('regional_alert_report_reject', { p_request: requestId, p_reason: reason?.trim() || null })
