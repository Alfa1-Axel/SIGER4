import { roleLabel } from '../../types/roles'
import { eventLabel } from '../regionalAlerts'

export const TABLE_LABELS: Record<string, string> = {
  stations: 'Cuarteles',
  profiles: 'Usuarios',
  user_roles: 'Roles de usuario',
  user_scopes: 'Alcances de usuario',
  courses: 'Escuela / Cursos',
  course_stations: 'Cuarteles participantes de un curso',
  vehicles: 'Móviles',
  personnel: 'Personal del cuartel',
  documents: 'Documentos',
  document_versions: 'Versiones de documentos',
  subsedes: 'Subsedes',
  regions: 'Regionales',
  notifications: 'Notificaciones',
  attendance_summaries: 'Asistencias',
  intervention_summaries: 'Intervenciones',
  reports: 'Reportes',
  station_history_events: 'Historial institucional',
  calendar_events: 'Calendario',
  inventory_items: 'Inventario Regional',
  inventory_loan_requests: 'Solicitudes de préstamo',
  departments: 'Departamentos',
  department_members: 'Miembros de departamento',
  department_activity_reports: 'Informes de actividad de departamentos',
  department_manual_members: 'Integrantes manuales de departamento',
  system_settings: 'Configuración del sistema',
  school_departments: 'Departamentos de Escuela (lista anterior, unificada)',
  school_department_members: 'Coordinadores de Avales por departamento (lista anterior, unificada)',
  school_avales_documents: 'Avales regionales (Escuela)',
  map_reference_points: 'Puntos del Mapa Regional',
  map_point_sheet_proposals: 'Propuestas de cambio de fichas del mapa',
  map_point_files: 'Archivos de fichas del mapa',
  map_point_verifications: 'Verificaciones de puntos de abastecimiento',
  regional_alerts: 'Alertas Regionales',
  regional_alert_config: 'Alertas Regionales (receptores y delegados)',
}

export function translateTable(tableName: string): string {
  return TABLE_LABELS[tableName] ?? tableName
}

export const ACTION_LABELS: Record<string, string> = {
  insert: 'Creación',
  update: 'Modificación',
  delete: 'Eliminación',
  renew: 'Renovación',
  archive: 'Archivado',
  unarchive: 'Reactivación',
  delegated_create: 'Alta delegada de un miembro de departamento',
  reporte_generado: 'Reporte generado',
  analisis_ia_reporte: 'Análisis con IA',
  solicitud_reporte: 'Solicitud de reporte',
}

// Las acciones de Alertas Regionales se guardan como regional_alert_<movimiento> (convocatoria_creada, ficha_enviada…): se
// muestran con el mismo nombre que en la historia de la convocatoria.
const REGIONAL_ALERT_ACTION_PREFIX = 'regional_alert_'

export function translateAction(action: string): string {
  if (ACTION_LABELS[action]) return ACTION_LABELS[action]
  if (action.startsWith(REGIONAL_ALERT_ACTION_PREFIX)) return eventLabel(action.slice(REGIONAL_ALERT_ACTION_PREFIX.length))
  return action
}

// Etiquetas de campo, compartidas entre todas las tablas auditadas: son los
// mismos nombres de columna (station_id, title, status, etc.) reutilizados en
// varias tablas con el mismo significado institucional.
export const FIELD_LABELS: Record<string, string> = {
  id: 'ID',
  region_id: 'Regional',
  subsede_id: 'Subsede',
  station_id: 'Cuartel',
  profile_id: 'Usuario',
  actor_profile_id: 'Usuario',
  instructor_profile_id: 'Instructor',
  uploaded_by_profile_id: 'Subido por',
  document_id: 'Documento',
  course_id: 'Curso',
  auth_user_id: 'Cuenta de acceso',
  name: 'Nombre',
  full_name: 'Nombre completo',
  first_name: 'Nombre',
  last_name: 'Apellido',
  national_id: 'DNI',
  role_function: 'Cargo / función',
  department: 'Departamento',
  join_date: 'Fecha de ingreso',
  code: 'Código',
  title: 'Título',
  category: 'Categoría',
  description: 'Descripción',
  status: 'Estado',
  phone: 'Teléfono',
  whatsapp_phone: 'WhatsApp',
  email: 'Email',
  address: 'Dirección',
  zone: 'Zona',
  social_media: 'Redes sociales',
  response_time_minutes: 'Tiempo de respuesta (min)',
  personnel_count: 'Cantidad de personal',
  vehicles_count: 'Cantidad de móviles',
  founded_year: 'Año de fundación',
  cover_image_url: 'Imagen de portada',
  logo_url: 'Logo',
  avatar_url: 'Foto de perfil',
  rank: 'Jerarquía',
  position: 'Cargo',
  seniority_start_date: 'Antigüedad desde',
  is_active: 'Activo',
  is_read: 'Leído',
  app_update_id: 'Novedad del sistema',
  role: 'Rol',
  scope_type: 'Alcance',
  type: 'Tipo',
  body: 'Contenido',
  period_start: 'Inicio del período',
  period_end: 'Fin del período',
  attendance_rate: 'Tasa de asistencia',
  total_members: 'Efectivos de referencia',
  present_average: 'Presentes (promedio, dato anterior)',
  total_count: 'Cantidad total',
  time_of_day: 'Franja horaria',
  work_hours: 'Horas de trabajo',
  start_date: 'Fecha de inicio',
  end_date: 'Fecha de fin',
  progress_percent: 'Progreso (%)',
  enrolled_count: 'Inscriptos',
  attendees_count: 'Asistentes',
  hours: 'Horas',
  days: 'Días',
  speakers: 'Disertantes',
  internal_code: 'Código interno',
  vehicle_type: 'Tipo de móvil',
  plate: 'Patente',
  water_capacity_liters: 'Capacidad de agua (L)',
  crew_capacity: 'Capacidad de personal',
  observations: 'Observaciones',
  last_service_at: 'Último service',
  storage_path: 'Archivo',
  visibility: 'Visibilidad',
  note: 'Nota',
  reason: 'Motivo',
  event_date: 'Fecha del evento',
  is_highlighted: 'Destacado',
  attachments: 'Adjuntos',
  created_by_profile_id: 'Cargado por',
  event_type: 'Tipo de evento',
  starts_at: 'Inicio',
  ends_at: 'Fin',
  all_day: 'Todo el día',
  notify_on_create: 'Notificar al crear',
  notify_before_minutes: 'Recordatorio previo (min)',
  reminder_sent_at: 'Recordatorio enviado el',
  overdue_notified_at: 'Aviso de vencido enviado el',
  created_at: 'Creado el',
  updated_at: 'Actualizado el',
  inventory_item_id: 'Elemento del inventario',
  requesting_station_id: 'Cuartel solicitante',
  requested_by_profile_id: 'Solicitado por',
  responsible_profile_id: 'Responsable',
  request_reason: 'Motivo de la solicitud',
  requested_from: 'Solicitado desde',
  expected_return_at: 'Devolución esperada',
  approved_by_profile_id: 'Aprobado por',
  approved_at: 'Aprobado el',
  rejected_by_profile_id: 'Rechazado por',
  rejected_at: 'Rechazado el',
  rejection_reason: 'Motivo del rechazo',
  delivered_at: 'Retirado el',
  delivered_by_profile_id: 'Retirado por',
  returned_at: 'Devuelto el',
  returned_by_profile_id: 'Devuelto por',
  delivery_condition: 'Estado al retirar',
  return_condition: 'Estado al devolver',
  department_id: 'Departamento',
  department_name: 'Nombre del departamento',
  created_by: 'Dado de alta por',
  created_by_role: 'Rol de quien dio de alta',
  coordinator_profile_id: 'Coordinador',
  contact_info: 'Contacto',
  activity_date: 'Fecha de la actividad',
  activity_type: 'Tipo de actividad',
  hours_worked: 'Horas trabajadas',
  slug: 'Identificador',
  storage_bucket: 'Bucket de almacenamiento',
  file_name: 'Nombre del archivo',
  mime_type: 'Tipo de archivo',
  file_size: 'Tamaño (bytes)',
  uploaded_by_name: 'Cargado por (nombre)',
  is_archived: 'Archivado',
  archived_at: 'Fecha de archivado',
  archive_reason: 'Motivo del archivado',
  person_profile_id: 'Persona del aval',
  person_name: 'Nombre de la persona',
  reference_year: 'Año del aval',
  renewed_at: 'Última renovación',
  renewed_by_profile_id: 'Renovado por',
  renewed_by_name: 'Nombre de quien renovó',
  renewal_count: 'Renovaciones',
  renewal_key: 'Clave de renovación',
  archived_by_profile_id: 'Archivado por',
  member_role: 'Función en el departamento',
  report_type: 'Tipo de informe',
  subtype: 'Clase del punto',
  verified_on: 'Fecha de verificación',
  verified_by_name: 'Verificó',
  result: 'Resultado',
  problems: 'Problemas informados',
  follow_up: 'Seguimiento',
  follow_up_status: 'Estado del seguimiento',
  follow_up_resolution: 'Cómo se resolvió',
  file_kind: 'Clase de archivo',
  proposed_by_name: 'Propuesto por',
  review_note: 'Nota de quien validó',
  report_date: 'Fecha del informe',
  latitude: 'Latitud',
  longitude: 'Longitud',
  map_notes: 'Notas del mapa',
  responsible_name: 'Responsable',
  folder_id: 'Carpeta',
}

export function translateField(field: string): string {
  return FIELD_LABELS[field] ?? field
}

const STATUS_LABELS: Record<string, string> = {
  operativo: 'Operativo',
  no_operativo: 'No operativo',
  mantenimiento: 'En mantenimiento',
  fuera_de_servicio: 'Fuera de servicio',
  planificado: 'Planificado',
  en_curso: 'En curso',
  finalizado: 'Finalizado',
  cancelado: 'Cancelado',
  activo: 'Activo',
  licencia: 'Licencia',
  baja: 'Baja',
  reserva: 'Reserva',
  aspirante: 'Aspirante',
  programado: 'Programado',
  pendiente: 'Pendiente',
  aprobada: 'Aprobada',
  rechazada: 'Rechazada',
  retirada: 'Retirada',
  devuelta: 'Devuelta',
  cancelada: 'Cancelada',
}

const SCOPE_TYPE_LABELS: Record<string, string> = {
  system: 'Sistema',
  region: 'Regional',
  subsede: 'Subsede',
  station: 'Cuartel',
  escuela: 'Escuela',
}

// Campo propio (activity_type), no comparte STATUS_LABELS -- department_activity_reports
// no tiene columna "status", así que no hay ambigüedad con otras tablas.
const DEPARTMENT_ACTIVITY_TYPE_LABELS: Record<string, string> = {
  reunion: 'Reunión',
  capacitacion: 'Capacitación',
  practica: 'Práctica',
  mantenimiento: 'Mantenimiento',
  gestion: 'Gestión',
  informe: 'Informe',
  otro: 'Otro',
}

const NOTIFICATION_TYPE_LABELS: Record<string, string> = {
  informe_departamento: 'Informe de departamento',
  aviso_departamento: 'Aviso de departamento',
  curso_nuevo: 'Curso nuevo',
  circular_nueva: 'Circular nueva',
  asistencia_pendiente: 'Asistencia pendiente',
  estadisticas_nuevas: 'Estadísticas nuevas',
  cambio_estado: 'Cambio de estado',
  actividad_proxima: 'Actividad próxima',
  documento_actualizado: 'Documento actualizado',
  reporte_generado: 'Reporte generado',
  prestamo_solicitado: 'Préstamo solicitado',
  prestamo_aprobado: 'Préstamo aprobado',
  prestamo_rechazado: 'Préstamo rechazado',
  prestamo_devuelto: 'Préstamo devuelto',
  alerta_admin: 'Alerta administrativa',
  prestamo_por_vencer: 'Préstamo por vencer',
  prestamo_vencido: 'Préstamo vencido',
  actualizacion_sistema: 'Novedad del sistema',
  actualizacion_publicada: 'Actualización',
}

const BOOLEAN_LABELS: Record<string, string> = { true: 'Sí', false: 'No' }

// Traduce el VALOR de un campo cuando es un enum/rol/booleano conocido. Los
// UUID de FK (region_id, station_id, etc.) se resuelven aparte, por nombre de
// entidad, via el diccionario que arma buildEntityLookup().
export function translateValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (field === 'role' && typeof value === 'string') return roleLabel(value)
  if (field === 'status' && typeof value === 'string') return STATUS_LABELS[value] ?? value
  if (field === 'scope_type' && typeof value === 'string') return SCOPE_TYPE_LABELS[value] ?? value
  if (field === 'type' && typeof value === 'string') return NOTIFICATION_TYPE_LABELS[value] ?? value
  if (field === 'activity_type' && typeof value === 'string') return DEPARTMENT_ACTIVITY_TYPE_LABELS[value] ?? value
  if (typeof value === 'boolean') return BOOLEAN_LABELS[String(value)]
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

export interface EntityLookup {
  (uuid: string): string | null
}

// Campos que son foreign keys a una entidad con nombre propio: cuando el
// lookup encuentra el uuid, se muestra el nombre en vez del uuid crudo.
const NAME_RESOLVABLE_FIELDS = new Set([
  'region_id',
  'subsede_id',
  'station_id',
  'profile_id',
  'actor_profile_id',
  'instructor_profile_id',
  'uploaded_by_profile_id',
  'document_id',
  'course_id',
  'inventory_item_id',
  'requesting_station_id',
  'requested_by_profile_id',
  'approved_by_profile_id',
  'rejected_by_profile_id',
  'delivered_by_profile_id',
  'returned_by_profile_id',
  'department_id',
  'coordinator_profile_id',
  'archived_by_profile_id',
  'created_by_profile_id',
])

export function resolveDisplayValue(field: string, value: unknown, lookup: EntityLookup): string {
  if (NAME_RESOLVABLE_FIELDS.has(field) && typeof value === 'string' && value) {
    const resolved = lookup(value)
    if (resolved) return resolved
  }
  return translateValue(field, value)
}

const HIDDEN_FIELDS = new Set(['id', 'created_at', 'updated_at', 'row_version', 'updated_by_profile_id'])

export interface FieldDiff {
  field: string
  label: string
  before: string
  after: string
  changed: boolean
}

// Compara old_value/new_value campo por campo. Para un insert, oldRow es null
// y todos los campos figuran como "nuevos" (before "—"); para un delete,
// newRow es null. Los campos técnicos (id, timestamps) se ocultan porque no
// aportan a una lectura institucional del cambio.
export function buildFieldDiff(
  oldRow: Record<string, unknown> | null,
  newRow: Record<string, unknown> | null,
  lookup: EntityLookup,
): FieldDiff[] {
  const fields = new Set([...Object.keys(oldRow ?? {}), ...Object.keys(newRow ?? {})])
  const diffs: FieldDiff[] = []

  for (const field of fields) {
    if (HIDDEN_FIELDS.has(field)) continue
    const beforeRaw = oldRow ? oldRow[field] : undefined
    const afterRaw = newRow ? newRow[field] : undefined
    const before = oldRow ? resolveDisplayValue(field, beforeRaw, lookup) : '—'
    const after = newRow ? resolveDisplayValue(field, afterRaw, lookup) : '—'
    const changed = JSON.stringify(beforeRaw) !== JSON.stringify(afterRaw)

    if (!oldRow || !newRow || changed) {
      diffs.push({ field, label: translateField(field), before, after, changed: !oldRow || !newRow || changed })
    }
  }

  return diffs.sort((a, b) => a.label.localeCompare(b.label, 'es'))
}

// Frase simple para la vista principal, ej. "Juan Pérez modificó Cuarteles
// (Villa del Rosario)". Cuando el registro no tiene nombre propio resoluble,
// cae a una frase generica por tabla/accion.
export function buildEventSummary(
  actorName: string | null,
  action: string,
  tableName: string,
  entityName: string | null,
): string {
  const who = actorName ?? 'El sistema'
  const tableLabel = translateTable(tableName)
  if (action === 'delegated_create') {
    return entityName ? `${who} dio de alta a ${entityName} como miembro de departamento` : `${who} dio de alta a un miembro de departamento`
  }
  const verb = action === 'insert' ? 'creó' : action === 'delete' ? 'eliminó' : action === 'update' ? 'modificó' : null

  if (verb) {
    return entityName ? `${who} ${verb} ${tableLabel.toLowerCase()}: ${entityName}` : `${who} ${verb} un registro de ${tableLabel.toLowerCase()}`
  }

  return `${who} generó un evento de "${translateAction(action)}" en ${tableLabel.toLowerCase()}`
}
