import type { ActiveAlertItem } from './api/regionalAlerts'

// Reglas de la puerta global de Alertas Regionales (components/regionalAlerts/RegionalAlertGate.tsx): qué alerta se muestra a
// pantalla completa, en qué orden y cuándo no corresponde mostrarla. Son funciones puras: no leen la pantalla ni la red, así se
// prueban solas (tests/backend/release/alerts-app-check.mjs).
//
// Reglas, en este orden:
//   1. Una alerta roja sin confirmar va primero; después, una unidad en movimiento cuya convocatoria se levantó (falta confirmar
//      el retorno); después, una amarilla sin confirmar.
//   2. A igual nivel, una convocatoria real va antes que un simulacro: nunca un simulacro tapa una emergencia.
//   3. A igual nivel y tipo, la que lleva más tiempo esperando.
//   4. Lo ya confirmado, levantado o finalizado no se muestra (la consulta solo trae lo que sigue pidiendo algo).
//   5. Si la persona abrió la convocatoria desde la propia pantalla de alerta ("Abrir la convocatoria"), dentro de esa convocatoria
//      no se superpone nada: ahí está la misma confirmación. Entrar a la convocatoria por otro camino (tocar el aviso del sistema,
//      un enlace, el Inicio) NO la exime: la pantalla operativa aparece igual, para confirmar de un toque.
//   6. Una roja sin confirmar no se pospone nunca; una amarilla se puede dejar un minuto y vuelve.

export type GateTone = 'red' | 'yellow' | 'return'

export const SNOOZE_MS = 60_000

export function toneOf(item: ActiveAlertItem): GateTone {
  if (item.needs_return && !item.needs_confirmation) return 'return'
  return item.level === 'roja' ? 'red' : 'yellow'
}

// Orden de atención: menor número, más urgente.
export function gatePriority(item: ActiveAlertItem): number {
  if (item.needs_confirmation && item.level === 'roja') return 0
  if (item.needs_return) return 1
  if (item.needs_confirmation) return 2
  return 3
}

export function compareForGate(a: ActiveAlertItem, b: ActiveAlertItem): number {
  const byPriority = gatePriority(a) - gatePriority(b)
  if (byPriority !== 0) return byPriority
  // Real antes que simulacro dentro del mismo nivel.
  if (a.kind !== b.kind) return a.kind === 'real' ? -1 : 1
  const bySince = a.level_since.localeCompare(b.level_since)
  if (bySince !== 0) return bySince
  return a.alert_station_id.localeCompare(b.alert_station_id)
}

// ¿La persona está dentro de la pantalla de esta convocatoria (detalle o informe)?
export function isOnOwnAlertRoute(pathname: string, alertId: string): boolean {
  const base = `/alertas-regionales/${alertId}`
  return pathname === base || pathname.startsWith(`${base}/`)
}

// Una roja sin confirmar nunca se pospone; una amarilla (o un retorno) sí, por un minuto.
export function canSnooze(item: ActiveAlertItem): boolean {
  return !(item.level === 'roja' && item.needs_confirmation) && !item.needs_return
}

export interface GateContext {
  pathname: string
  // alert_station_id → hasta cuándo (ms) quedó pospuesta.
  snoozed: Readonly<Record<string, number>>
  now: number
  // Confirmadas desde esta pantalla: se ocultan sin esperar a que vuelva la consulta.
  confirmed: ReadonlySet<string>
  // Convocatoria que la persona abrió desde la pantalla de alerta: mientras siga dentro de ella, no se superpone nada.
  opened: string | null
}

export function buildGateQueue(attention: readonly ActiveAlertItem[], ctx: GateContext): ActiveAlertItem[] {
  return attention
    .filter((item) => item.needs_confirmation || item.needs_return)
    .filter((item) => !(ctx.confirmed.has(item.alert_station_id) && !item.needs_return))
    .filter((item) => !(ctx.opened === item.alert_id && isOnOwnAlertRoute(ctx.pathname, item.alert_id)))
    .filter((item) => {
      const until = ctx.snoozed[item.alert_station_id]
      return !(until && until > ctx.now && canSnooze(item))
    })
    .sort(compareForGate)
}

// La alerta a la vista: la que la persona eligió de la lista de pendientes (si sigue en la cola) o, si no, la más urgente.
export function pickCurrent(queue: readonly ActiveAlertItem[], pickedStationId: string | null): ActiveAlertItem | null {
  return queue.find((item) => item.alert_station_id === pickedStationId) ?? queue[0] ?? null
}

// Sonido local de la alerta a la vista (el retorno suena suave, como una amarilla).
export function soundLevelOf(item: ActiveAlertItem | null): 'roja' | 'amarilla' | null {
  if (!item) return null
  return item.needs_confirmation ? (item.level === 'roja' ? 'roja' : 'amarilla') : 'amarilla'
}

// Aviso largo de la pantalla cuando el aparato no tiene red: lo que se ve puede estar desactualizado y la confirmación necesita red.
export const OFFLINE_NOTICE = 'Sin conexión. Puede haber cambios que no ves y no se puede confirmar hasta recuperarla: la alerta sigue acá.'

// Línea corta (cabe en una línea a 320 px) con qué tan fresco es lo que se ve.
export function freshnessLabel(connection: 'ok' | 'degraded' | 'offline', lastUpdateAt: number | null, now: number): string {
  if (connection === 'offline') return 'Sin conexión'
  if (lastUpdateAt === null) return 'Actualizando…'
  const seconds = Math.max(0, Math.round((now - lastUpdateAt) / 1000))
  const ago = seconds < 5 ? 'recién' : seconds < 60 ? `hace ${seconds} s` : `hace ${Math.floor(seconds / 60)} min`
  return connection === 'degraded' ? `Conexión inestable · ${ago}` : `Conectado · actualizado ${ago}`
}
