import { useContext } from 'react'
import { NO_ALERTS_VALUE, RegionalAlertsContext } from './regionalAlertsContext'
import type { RegionalAlertsContextValue } from './regionalAlertsContext'

// Estado de Alertas Regionales para toda la aplicación (qué puede hacer la persona y qué tiene que atender ahora).
export function useRegionalAlerts(): RegionalAlertsContextValue {
  return useContext(RegionalAlertsContext) ?? NO_ALERTS_VALUE
}
