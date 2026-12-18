import { createContext } from 'react'
import { NO_ALERT_ACCESS } from '../lib/api/regionalAlerts'
import type { ActiveAlertItem, AlertSummaryCounts, RegionalAlertAccess } from '../lib/api/regionalAlerts'

// Valores compartidos de Alertas Regionales (el proveedor está en components/regionalAlerts/RegionalAlertsProvider.tsx y el
// acceso desde las pantallas, en hooks/useRegionalAlerts.ts).

// Una convocatoria abierta, tal como la ve quien opera: solo lo que informa la base (contadores reales, nada calculado a ojo).
export interface OpenAlertSummary {
  id: string
  code: string
  kind: 'real' | 'simulacro'
  description: string
  issued_at: string | null
  // El nivel más alto que sigue vigente: roja si queda algún cuartel en roja, si no amarilla, y 'levantada' si ya no queda ninguno.
  level: 'roja' | 'amarilla' | 'levantada'
  counts: AlertSummaryCounts
}

// Lo que necesita ver quien opera convocatorias (Coordinación, delegados, Informática) estando en cualquier pantalla.
export interface ControlSummary {
  open: number
  noResponse: number
  contactPending: number
  // Si hay una sola convocatoria abierta, a cuál ir.
  singleId: string | null
  // Las convocatorias abiertas, la más urgente primero (reales antes que simulacros; roja antes que amarilla).
  alerts: OpenAlertSummary[]
}

export const NO_CONTROL: ControlSummary = { open: 0, noResponse: 0, contactPending: 0, singleId: null, alerts: [] }

// Qué disparó una consulta (sirve para decidir con qué urgencia se hace y para el diagnóstico).
export type RefreshReason = 'mount' | 'session' | 'visible' | 'focus' | 'pageshow' | 'resume' | 'online' | 'sw-push' | 'sw-open' | 'realtime' | 'poll' | 'retry' | 'manual'

// Estado de la conexión con el servidor: 'ok' (la última consulta salió bien), 'degraded' (la última falló o tardó demasiado) y
// 'offline' (el aparato no tiene red).
export type ConnectionState = 'ok' | 'degraded' | 'offline'
export type RealtimeState = 'connecting' | 'ok' | 'down'

export interface RegionalAlertsContextValue {
  access: RegionalAlertAccess
  control: ControlSummary
  // Todo lo activo de esta persona (de sus cuarteles).
  active: ActiveAlertItem[]
  // Lo que exige una acción ya: confirmar la recepción, o confirmar el retorno de una unidad en movimiento.
  attention: ActiveAlertItem[]
  loaded: boolean
  // false si la base dice que el módulo no existe (migraciones sin aplicar, o el servidor recargando su esquema): se consulta de a
  // poco y se recupera sola apenas responde.
  available: boolean
  // Sube cada vez que llegan datos nuevos: las pantallas lo usan para volver a cargarse.
  version: number
  // Cuándo (ms) salió bien la última consulta, y cómo está la conexión: la pantalla de alerta lo muestra para que se sepa qué tan
  // fresco es lo que se ve.
  lastUpdateAt: number | null
  connection: ConnectionState
  realtime: RealtimeState
  refresh: (reason?: RefreshReason) => Promise<void>
}

export const RegionalAlertsContext = createContext<RegionalAlertsContextValue | undefined>(undefined)

// Fuera del proveedor (pantallas de ingreso, pruebas) no hay alertas: nunca rompe.
export const NO_ALERTS_VALUE: RegionalAlertsContextValue = {
  access: NO_ALERT_ACCESS,
  control: NO_CONTROL,
  active: [],
  attention: [],
  loaded: true,
  available: false,
  version: 0,
  lastUpdateAt: null,
  connection: 'ok',
  realtime: 'connecting',
  refresh: async () => undefined,
}
