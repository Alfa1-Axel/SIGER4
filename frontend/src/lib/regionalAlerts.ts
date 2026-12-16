import type { AlertEvent, AlertKind, AlertLevel, AlertStatus, StationState } from './api/regionalAlerts'

// Textos y reglas de presentación de Alertas Regionales. "Regional", nunca "Región". Nada de esto autoriza ni decide: lo que
// se puede hacer y en qué estado lo decide siempre la base (las funciones de las migraciones 0124 a 0129).

export const DRILL_BANNER = 'SIMULACRO — NO MOVILIZAR RECURSOS'
export const ALERTS_PATH = '/alertas-regionales'

export const ALERT_STATUS_LABEL: Record<AlertStatus, string> = {
  borrador: 'Borrador',
  activa: 'Activa',
  movilizacion_parcial: 'Movilización parcial',
  rojas_levantadas: 'Rojas levantadas',
  amarillas_levantadas: 'Amarillas levantadas',
  finalizada: 'Finalizada',
  archivada: 'Archivada',
}

export const ALERT_KIND_LABEL: Record<AlertKind, string> = { real: 'Convocatoria real', simulacro: 'Simulacro' }

export function levelLabel(level: AlertLevel | string | null | undefined): string {
  if (level === 'roja') return 'Alerta roja'
  if (level === 'amarilla') return 'Alerta amarilla'
  return 'Alerta'
}

export function levelAction(level: AlertLevel): string {
  return level === 'roja' ? 'Movilización: salir con la unidad.' : 'Preparación: informar recursos.'
}

// Estado del cuartel en palabras de todos los días. La amarilla y la roja usan los mismos estados de base con otro nombre.
export function stationStateLabel(state: StationState, level: AlertLevel): string {
  switch (state) {
    case 'pendiente':
      return 'Pendiente de confirmar'
    case 'sin_respuesta':
      return 'Sin respuesta'
    case 'levantada':
      return 'Levantada'
    case 'recibida':
      return 'Recibida'
    case 'preparando':
      return 'Preparando respuesta'
    case 'ficha_enviada':
      return 'Ficha enviada'
    case 'roja_recibida':
      return 'Roja recibida'
    case 'desplazandose':
      return 'Unidad desplazándose'
    case 'retorno':
      return level === 'roja' ? 'Retornó a su jurisdicción' : 'Retornó'
    default:
      return state
  }
}

export type Tone = 'danger' | 'warning' | 'info' | 'success' | 'neutral'

export function stationTone(state: StationState, level: AlertLevel): Tone {
  if (state === 'sin_respuesta') return 'danger'
  if (state === 'levantada') return 'neutral'
  if (state === 'retorno' || state === 'ficha_enviada') return 'success'
  if (state === 'desplazandose' || state === 'roja_recibida') return 'info'
  if (state === 'pendiente') return level === 'roja' ? 'danger' : 'warning'
  return 'info'
}

export function statusTone(status: AlertStatus): Tone {
  if (status === 'activa' || status === 'movilizacion_parcial') return 'danger'
  if (status === 'borrador') return 'neutral'
  if (status === 'rojas_levantadas' || status === 'amarillas_levantadas') return 'warning'
  return 'neutral'
}

export const toneBadgeClass: Record<Tone, string> = {
  danger: 'badge badge-danger',
  warning: 'badge badge-warning',
  info: 'badge badge-info',
  success: 'badge badge-success',
  neutral: 'badge badge-neutral',
}

export function isOpenStatus(status: AlertStatus): boolean {
  return status !== 'finalizada' && status !== 'archivada' && status !== 'borrador'
}

// Nombres del historial en lenguaje de todos los días.
const EVENT_LABELS: Record<string, string> = {
  convocatoria_creada: 'Convocatoria creada',
  convocatoria_emitida: 'Convocatoria emitida',
  convocatoria_modificada: 'Datos de la convocatoria modificados',
  convocatoria_finalizada: 'Convocatoria finalizada',
  convocatoria_archivada: 'Convocatoria archivada',
  borrador_descartado: 'Borrador descartado',
  cuartel_quitado_borrador: 'Cuartel quitado del borrador',
  estado_convocatoria: 'Cambio de estado de la convocatoria',
  amarilla_emitida: 'Alerta amarilla emitida',
  roja_directa_emitida: 'Alerta roja emitida (directa)',
  pasada_a_roja: 'Pasó de amarilla a roja',
  amarilla_recibida: 'Alerta amarilla recibida',
  roja_recibida: 'Alerta roja recibida',
  alerta_vista: 'Abrió la alerta',
  receptores_modificados: 'Receptores modificados',
  ficha_enviada: 'Ficha de recursos enviada',
  ficha_modificada_coordinacion: 'Ficha modificada por la Coordinación',
  ficha_reabierta: 'Ficha reabierta',
  unidad_desplazandose: 'Unidad desplazándose',
  unidad_retorno: 'Retorno a la jurisdicción confirmado',
  sin_respuesta: 'Sin respuesta a los 5 minutos',
  contacto_registrado: 'Contacto registrado',
  alerta_levantada: 'Alerta levantada',
  config_receptores: 'Receptores de un cuartel configurados',
  delegado_autorizado: 'Delegado autorizado',
  delegado_revocado: 'Delegado revocado',
  informe_consultado: 'Informe consultado',
  informe_descargado: 'Informe descargado',
  informe_acceso_solicitado: 'Acceso al informe solicitado',
  informe_acceso_otorgado: 'Acceso al informe otorgado',
  informe_acceso_rechazado: 'Acceso al informe rechazado',
}

export function eventLabel(event: Pick<AlertEvent, 'event_type'> | string): string {
  const type = typeof event === 'string' ? event : event.event_type
  if (EVENT_LABELS[type]) return EVENT_LABELS[type]
  const text = type.replace(/_/g, ' ').trim()
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : 'Novedad'
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

// Hora del día sin segundos ("19:36"): para el aviso en pantalla.
export function formatClock(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })
}

// "hace 4 min 12 s". El tiempo corre desde la hora del servidor de la convocatoria, no desde el reloj del aparato más allá de la
// diferencia con ahora.
export function formatElapsed(fromIso: string | null | undefined, nowMs: number): string {
  if (!fromIso) return '—'
  const from = new Date(fromIso).getTime()
  if (Number.isNaN(from)) return '—'
  const total = Math.max(0, Math.floor((nowMs - from) / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) return `${hours} h ${minutes} min`
  if (minutes > 0) return `${minutes} min ${String(seconds).padStart(2, '0')} s`
  return `${seconds} s`
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return '—'
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  if (minutes < 60) return `${minutes} min ${String(rest).padStart(2, '0')} s`
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

export function formatLiters(liters: number | null | undefined): string {
  if (liters === null || liters === undefined) return '—'
  return `${Math.round(liters).toLocaleString('es-AR')} L`
}

export function alertPath(alertId: string, alertStationId?: string | null): string {
  return `${ALERTS_PATH}/${alertId}${alertStationId ? `?cuartel=${alertStationId}` : ''}`
}

// Texto prearmado del WhatsApp a un cuartel que no confirmó (no incluye datos sensibles: solo qué se espera).
export function whatsappNoResponseMessage(input: { code: string; stationName: string; level: AlertLevel; drill: boolean }): string {
  const drill = input.drill ? 'SIMULACRO. ' : ''
  return `${drill}Alertas Regionales ${input.code}: ${input.stationName} tiene una ${levelLabel(input.level).toLowerCase()} sin confirmar. Por favor abrí SIGER4 y confirmá la recepción, o respondé este mensaje.`
}

// Tiempo hasta que se considera sin respuesta (el despachador de la base usa la misma cifra: 5 minutos).
export const NO_RESPONSE_SECONDS = 300
