import { createContext } from 'react'
import { NO_ALERT_ACCESS } from '../lib/api/regionalAlerts'
import type { ActiveAlertItem, RegionalAlertAccess } from '../lib/api/regionalAlerts'

// Valores compartidos de Alertas Regionales (el proveedor está en components/regionalAlerts/RegionalAlertsProvider.tsx y el
// acceso desde las pantallas, en hooks/useRegionalAlerts.ts).

// Lo que necesita ver quien opera convocatorias (Coordinación, delegados, Informática) estando en cualquier pantalla.
export interface ControlSummary {
  open: number
  noResponse: number
  contactPending: number
  // Si hay una sola convocatoria abierta, a cuál ir.
  singleId: string | null
}

export const NO_CONTROL: ControlSummary = { open: 0, noResponse: 0, contactPending: 0, singleId: null }

export interface RegionalAlertsContextValue {
  access: RegionalAlertAccess
  control: ControlSummary
  // Todo lo activo de esta persona (de sus cuarteles).
  active: ActiveAlertItem[]
  // Lo que exige una acción ya: confirmar la recepción, o confirmar el retorno de una unidad en movimiento.
  attention: ActiveAlertItem[]
  loaded: boolean
  // false si la base todavía no tiene el módulo (migraciones sin aplicar): no se sigue consultando.
  available: boolean
  // Sube cada vez que llegan datos nuevos: las pantallas lo usan para volver a cargarse.
  version: number
  refresh: () => Promise<void>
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
  refresh: async () => undefined,
}
