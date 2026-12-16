import { useNavigate } from 'react-router-dom'
import { Icon } from '../ui/Icon'
import { useRegionalAlerts } from '../../hooks/useRegionalAlerts'
import { ALERTS_PATH, alertPath } from '../../lib/regionalAlerts'

// Indicador fijo del encabezado: aparece mientras haya una convocatoria que atender (receptor) o abierta (Coordinación), en
// cualquier pantalla. Lleva el texto además del color: nunca se depende solo del rojo.
export function AlertIndicator() {
  const { active, control } = useRegionalAlerts()
  const navigate = useNavigate()
  const mine = active.filter((item) => item.alert_status !== 'finalizada' && item.alert_status !== 'archivada')
  const redMine = mine.filter((item) => item.level === 'roja' || item.needs_return).length

  if (mine.length === 0 && control.open === 0) return null

  const danger = redMine > 0 || control.noResponse > 0 || control.contactPending > 0
  let label: string
  let target: string
  if (mine.length > 0) {
    label = mine.length === 1 ? (mine[0].level === 'roja' ? 'Alerta roja activa' : 'Alerta amarilla activa') : `${mine.length} alertas activas`
    target = mine.length === 1 ? alertPath(mine[0].alert_id, mine[0].alert_station_id) : ALERTS_PATH
  } else {
    label = control.noResponse > 0 ? `${control.noResponse} ${control.noResponse === 1 ? 'cuartel sin respuesta' : 'cuarteles sin respuesta'}` : control.open === 1 ? 'Convocatoria activa' : `${control.open} convocatorias activas`
    target = control.singleId ? `${ALERTS_PATH}/${control.singleId}` : ALERTS_PATH
  }

  return (
    <button type="button" className={`ra-indicator ${danger ? 'is-danger' : 'is-warning'}`} onClick={() => navigate(target)} aria-label={`${label}. Abrir`} title={label}>
      <Icon name="alertTriangle" size={16} />
      <span className="ra-indicator-text">{label}</span>
    </button>
  )
}
