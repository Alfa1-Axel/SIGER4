import { Link } from 'react-router-dom'
import { Icon } from '../ui/Icon'
import { useRegionalAlerts } from '../../hooks/useRegionalAlerts'
import { ALERTS_PATH, DRILL_BANNER, alertPath, levelLabel, stationStateLabel } from '../../lib/regionalAlerts'

// Bloque fijo al principio del Inicio mientras haya alertas: va antes que el resto de las tarjetas. Receptores: cada cuartel con
// su alerta y lo que falta hacer. Coordinación: cuántas convocatorias están abiertas y si hay cuarteles sin respuesta.
export function ActiveAlertsPanel() {
  const { active, control } = useRegionalAlerts()
  const mine = active.filter((item) => item.alert_status !== 'finalizada' && item.alert_status !== 'archivada')
  if (mine.length === 0 && control.open === 0) return null

  return (
    <section className="ra-home-block" aria-label="Alertas Regionales activas" role="region">
      <h2 className="ra-home-title">
        <Icon name="alertTriangle" size={20} /> Alertas Regionales
      </h2>
      <ul className="ra-home-list">
        {mine.map((item) => {
          const red = item.level === 'roja'
          const action = item.needs_confirmation ? (red ? 'Confirmar la recepción' : 'Recibir y preparar recursos') : item.needs_return ? 'Confirmar el retorno a tu jurisdicción' : 'Abrir la convocatoria'
          return (
            <li key={item.alert_station_id} className={`ra-home-item ${red ? 'is-red' : 'is-yellow'}`}>
              {item.kind === 'simulacro' && <p className="ra-drill-inline">{DRILL_BANNER}</p>}
              <p className="ra-home-what">
                <strong>
                  {levelLabel(item.level)} · {item.station_name}
                </strong>
                <span>
                  {item.code} · {stationStateLabel(item.state, item.level)}
                </span>
              </p>
              <p className="ra-home-desc">{item.description}</p>
              <Link to={alertPath(item.alert_id, item.alert_station_id)} className={`btn ${item.needs_confirmation && red ? 'btn-danger' : 'btn-primary'} ra-big`}>
                {action}
              </Link>
            </li>
          )
        })}
        {mine.length === 0 && control.open > 0 && (
          <li className={`ra-home-item ${control.noResponse > 0 || control.contactPending > 0 ? 'is-red' : 'is-yellow'}`}>
            <p className="ra-home-what">
              <strong>
                {control.open} {control.open === 1 ? 'convocatoria abierta' : 'convocatorias abiertas'}
              </strong>
              {control.noResponse > 0 && <span>{control.noResponse} {control.noResponse === 1 ? 'cuartel sin respuesta' : 'cuarteles sin respuesta'}</span>}
              {control.contactPending > 0 && <span>Falta registrar {control.contactPending} {control.contactPending === 1 ? 'contacto' : 'contactos'}</span>}
            </p>
            <Link to={control.singleId ? `${ALERTS_PATH}/${control.singleId}` : ALERTS_PATH} className="btn btn-primary ra-big">
              Abrir la consola
            </Link>
          </li>
        )}
      </ul>
    </section>
  )
}
