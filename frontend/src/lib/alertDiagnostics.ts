import { useSyncExternalStore } from 'react'

// Registro de lo que hizo la recepción de alertas en ESTE aparato, para el diagnóstico de Mi perfil y ajustes → Recepción de
// alertas. Vive en memoria (se reinicia al abrir SIGER4) y NUNCA guarda secretos, claves, suscripciones ni el texto de una
// convocatoria: solo cuándo se consultó, cuántas alertas esperaban, qué mensaje del service worker llegó, el último error (en
// una línea corta) y por qué la pantalla operativa se mostró o se descartó una alerta.
//
// Quien lo escribe es el proveedor (RegionalAlertsProvider) y la puerta (RegionalAlertGate); quien lo lee es el diagnóstico. Son
// funciones simples y puras sobre un estado en memoria, así se prueban sin navegador (tests/backend/release/alerts-app-check.mjs).

export interface AlertDiagnostics {
  // Última consulta de alertas que salió bien: cuándo, qué la disparó y cuánto tardó.
  lastQueryAt: number | null
  lastQueryReason: string | null
  lastQueryMs: number | null
  // Cuántas alertas esperan una acción de esta persona (confirmar la recepción o el retorno) según esa consulta.
  pendingCount: number
  // Consultas hechas, falladas, cortadas por tiempo y descartadas por haber llegado ya una más nueva.
  queries: number
  failures: number
  timeouts: number
  superseded: number
  // Último mensaje que el service worker le mandó a la aplicación (aviso push que llegó o aviso del sistema que se tocó).
  lastSwMessage: { type: string; at: number } | null
  lastError: { text: string; at: number } | null
  // Por qué la pantalla operativa se mostró o no ("Mostrada: roja sin confirmar", "No mostrada: pospuesta…").
  lastDecision: { text: string; at: number } | null
}

const EMPTY: AlertDiagnostics = {
  lastQueryAt: null,
  lastQueryReason: null,
  lastQueryMs: null,
  pendingCount: 0,
  queries: 0,
  failures: 0,
  timeouts: 0,
  superseded: 0,
  lastSwMessage: null,
  lastError: null,
  lastDecision: null,
}

let state: AlertDiagnostics = EMPTY
const listeners = new Set<() => void>()

function update(patch: Partial<AlertDiagnostics>) {
  state = { ...state, ...patch }
  listeners.forEach((listener) => listener())
}

export function subscribeDiagnostics(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getDiagnostics(): AlertDiagnostics {
  return state
}

export function resetDiagnostics() {
  state = EMPTY
  listeners.forEach((listener) => listener())
}

export function useAlertDiagnostics(): AlertDiagnostics {
  return useSyncExternalStore(subscribeDiagnostics, getDiagnostics, getDiagnostics)
}

// Una línea corta y sin datos: el código o el nombre del error y, como mucho, 80 caracteres de su mensaje.
export function shortErrorText(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { code?: unknown; name?: unknown; message?: unknown }
    const head = typeof e.code === 'string' && e.code ? e.code : typeof e.name === 'string' && e.name ? e.name : 'Error'
    const message = typeof e.message === 'string' ? e.message.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
    return message ? `${head}: ${message}` : head
  }
  return typeof err === 'string' ? err.slice(0, 80) : 'Error'
}

export const diag = {
  queryStarted() {
    update({ queries: state.queries + 1 })
  },
  querySucceeded(info: { reason: string; ms: number; pending: number; at?: number }) {
    update({ lastQueryAt: info.at ?? Date.now(), lastQueryReason: info.reason, lastQueryMs: Math.max(0, Math.round(info.ms)), pendingCount: info.pending })
  },
  queryFailed(err: unknown, timedOut: boolean, at = Date.now()) {
    update({ failures: state.failures + 1, timeouts: state.timeouts + (timedOut ? 1 : 0), lastError: { text: shortErrorText(err), at } })
  },
  querySuperseded() {
    update({ superseded: state.superseded + 1 })
  },
  swMessage(type: string, at = Date.now()) {
    update({ lastSwMessage: { type, at } })
  },
  decision(text: string, at = Date.now()) {
    // El mismo motivo repetido no reescribe nada (la puerta se evalúa cada segundo).
    if (state.lastDecision?.text === text) return
    update({ lastDecision: { text, at } })
  },
}

// ---- Motivos de presentación o descarte (los usa la puerta; puros, para probarlos) ----------------------------------------------

export interface DecisionItem {
  level: 'roja' | 'amarilla'
  needs_confirmation: boolean
  needs_return: boolean
  alert_id: string
  alert_station_id: string
}

export interface DecisionInput {
  attention: readonly DecisionItem[]
  // Las que la puerta decidió mostrar (ya en orden) y la que está a la vista.
  queue: readonly DecisionItem[]
  current: DecisionItem | null
  snoozed: Readonly<Record<string, number>>
  confirmed: ReadonlySet<string>
  opened: string | null
  now: number
}

export function describeShown(item: DecisionItem, total: number): string {
  const what = item.needs_return && !item.needs_confirmation ? 'retorno por confirmar' : item.level === 'roja' ? 'roja sin confirmar' : 'amarilla sin confirmar'
  return total > 1 ? `Mostrada: ${what} (${total} en espera)` : `Mostrada: ${what}`
}

// Una frase que explica el estado de la puerta: qué alerta se ve o, si hay alertas esperando y ninguna se ve, por qué.
export function describeGateDecision(input: DecisionInput): string {
  if (input.current) return describeShown(input.current, input.queue.length)
  if (input.attention.length === 0) return 'Sin alertas pendientes para esta persona'
  const reasons = new Set<string>()
  for (const item of input.attention) {
    const until = input.snoozed[item.alert_station_id]
    if (input.confirmed.has(item.alert_station_id) && !item.needs_return) reasons.add('ya confirmada desde esta pantalla')
    else if (until && until > input.now) reasons.add('pospuesta por un minuto (solo una amarilla se pospone)')
    else if (input.opened === item.alert_id) reasons.add('se está viendo la convocatoria abierta desde la pantalla de alerta')
    else reasons.add('descartada por la puerta')
  }
  return `No mostrada: ${[...reasons].join('; ')}`
}

// ---- Estado del aparato (los usa el diagnóstico técnico; puros, para probarlos) ----------------------------------------------------

export interface PublishedVersion {
  version: string
  commit: string
}

export interface WorkerInfo {
  supported: boolean
  controlled: boolean
  active: boolean
  waiting: boolean
  installing: boolean
}

// Texto del estado del service worker (puro, para probarlo sin navegador).
export function describeWorker(info: WorkerInfo): { text: string; ok: boolean } {
  if (!info.supported) return { text: 'Este navegador no tiene service worker: no hay avisos con la aplicación cerrada.', ok: false }
  if (!info.active) return { text: info.installing ? 'Instalándose…' : 'Sin service worker activo todavía.', ok: false }
  if (!info.controlled) return { text: 'Activo, pero esta pantalla todavía no lo usa. Recargá SIGER4.', ok: false }
  if (info.waiting) return { text: 'Activo. Hay una versión nueva esperando: tocá «Actualizar ahora».', ok: false }
  return { text: 'Activo y controlando esta pantalla.', ok: true }
}

export function describeVersion(running: string, published: PublishedVersion | null | 'error'): { text: string; ok: boolean } {
  if (published === null) return { text: `${running} (comprobando la publicada…)`, ok: true }
  if (published === 'error') return { text: `${running} (no se pudo comprobar la versión publicada)`, ok: true }
  if (published.version === running) return { text: `${running}, la misma que está publicada.`, ok: true }
  return { text: `${running} en este aparato; publicada: ${published.version}. Este aparato tiene una versión distinta: actualizalo.`, ok: false }
}
