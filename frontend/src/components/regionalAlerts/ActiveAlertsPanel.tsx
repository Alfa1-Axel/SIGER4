import { Link } from 'react-router-dom'
import { Icon } from '../ui/Icon'
import { useRegionalAlerts } from '../../hooks/useRegionalAlerts'
import type { OpenAlertSummary } from '../../hooks/regionalAlertsContext'
import { ALERTS_PATH, DRILL_BANNER, alertPath, formatClock, levelLabel, stationStateLabel } from '../../lib/regionalAlerts'

// Bloque fijo al principio del Inicio (va antes que todas las demás tarjetas) para quien opera convocatorias y para quien recibe.
//
//   Coordinación, delegados e Informática:
//     - Sin convocatorias abiertas: una tarjeta tranquila (no parece una emergencia) para iniciar una convocatoria o un simulacro
//       rápido, y el acceso a las activas y al historial.
//     - Con convocatorias abiertas: una tarjeta por convocatoria, la más urgente primero. Roja = rojo vivo con borde, halo y pulso;
//       amarilla = ámbar de alta visibilidad con un pulso más moderado; un simulacro conserva la prioridad pero lleva SIEMPRE la
//       leyenda "SIMULACRO — NO MOVILIZAR RECURSOS" y borde punteado: no se puede confundir con una real.
//     - Todos los números son los que informa la base: nada se calcula a ojo ni se inventa.
//   Receptores de un cuartel: una tarjeta por alerta de su cuartel con lo que falta hacer.

type Tone = 'red' | 'yellow' | 'lifted'

const MAX_CARDS = 3

function toneOf(level: OpenAlertSummary['level']): Tone {
  return level === 'roja' ? 'red' : level === 'amarilla' ? 'yellow' : 'lifted'
}

function headline(tone: Tone, drill: boolean): string {
  const base = tone === 'red' ? 'ALERTA ROJA' : tone === 'yellow' ? 'ALERTA AMARILLA' : 'CONVOCATORIA LEVANTADA'
  return drill ? `SIMULACRO · ${base}` : base
}

function Stat({ label, value, strong = false }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className={`ra-alert-stat${strong && value > 0 ? ' is-strong' : ''}`}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

function ControlCard({ alert }: { alert: OpenAlertSummary }) {
  const tone = toneOf(alert.level)
  const drill = alert.kind === 'simulacro'
  const c = alert.counts
  // Quienes ya confirmaron entre los cuarteles que siguen convocados (activos y no retornados).
  const confirmed = Math.max(0, c.amarilla + c.roja - c.pendientes)
  return (
    <article className={`ra-alert-card is-${tone}${drill ? ' is-drill' : ''}`} aria-label={`${headline(tone, drill)}, ${alert.code}`}>
      <header className="ra-alert-card-head">
        <span className="ra-alert-card-icon" aria-hidden="true">
          <Icon name="alertTriangle" size={30} />
        </span>
        <div className="ra-alert-card-heads">
          <p className="ra-alert-card-kicker">
            {alert.code} · {drill ? 'Simulacro' : 'Convocatoria real'}
            {alert.issued_at ? ` · desde las ${formatClock(alert.issued_at)}` : ''}
          </p>
          <h2 className="ra-alert-card-title">{headline(tone, drill)}</h2>
        </div>
      </header>
      {drill && <p className="ra-alert-card-drill">{DRILL_BANNER}</p>}
      <p className="ra-alert-card-desc">{alert.description}</p>
      <dl className="ra-alert-stats">
        <Stat label="Convocados" value={c.total} />
        {tone === 'lifted' ? (
          <>
            <Stat label="Levantadas" value={c.levantadas} />
            <Stat label="Sin retorno" value={c.desplazandose} strong />
            <Stat label="Retornaron" value={c.retornaron} />
          </>
        ) : (
          <>
            <Stat label="Confirmaron" value={confirmed} />
            <Stat label="Sin confirmar" value={c.pendientes} strong />
            <Stat label="Desplazándose" value={c.desplazandose} />
          </>
        )}
      </dl>
      {c.sin_respuesta > 0 && (
        <p className="ra-alert-card-warn">
          {c.sin_respuesta} {c.sin_respuesta === 1 ? 'cuartel no respondió' : 'cuarteles no respondieron'} en el plazo.
          {c.contactos_pendientes > 0 ? ` Falta registrar ${c.contactos_pendientes} ${c.contactos_pendientes === 1 ? 'contacto' : 'contactos'}.` : ''}
        </p>
      )}
      <Link to={`${ALERTS_PATH}/${alert.id}`} className="btn btn-lg ra-alert-card-open">
        Abrir convocatoria
      </Link>
    </article>
  )
}

export function ActiveAlertsPanel() {
  const { access, active, control, loaded } = useRegionalAlerts()
  const mine = active.filter((item) => item.alert_status !== 'finalizada' && item.alert_status !== 'archivada')
  const controls = access.can_control
  if (!controls && mine.length === 0) return null
  // Quien opera necesita saber primero si tiene permisos: hasta entonces no se arma nada a medias.
  if (controls && !loaded && mine.length === 0) return null
  const canDrill = access.is_informatica || access.is_coordinator
  const shown = control.alerts.slice(0, MAX_CARDS)
  const hidden = control.alerts.length - shown.length

  return (
    <section className="ra-home" aria-label="Alertas Regionales">
      {mine.map((item) => {
        const red = item.level === 'roja'
        const tone: Tone = red ? 'red' : 'yellow'
        const drill = item.kind === 'simulacro'
        const action = item.needs_confirmation ? (red ? 'Confirmar la recepción' : 'Recibir y preparar recursos') : item.needs_return ? 'Confirmar el retorno a tu jurisdicción' : 'Abrir la convocatoria'
        return (
          <article key={item.alert_station_id} className={`ra-alert-card is-${tone}${drill ? ' is-drill' : ''}`} aria-label={`${headline(tone, drill)}, ${item.station_name}`}>
            <header className="ra-alert-card-head">
              <span className="ra-alert-card-icon" aria-hidden="true">
                <Icon name="alertTriangle" size={30} />
              </span>
              <div className="ra-alert-card-heads">
                <p className="ra-alert-card-kicker">
                  {item.code} · {item.station_name}
                </p>
                <h2 className="ra-alert-card-title">{headline(tone, drill)}</h2>
              </div>
            </header>
            {drill && <p className="ra-alert-card-drill">{DRILL_BANNER}</p>}
            <p className="ra-alert-card-desc">{item.description}</p>
            <p className="ra-alert-card-state">
              {levelLabel(item.level)} · {stationStateLabel(item.state, item.level)}
            </p>
            <Link to={alertPath(item.alert_id, item.alert_station_id)} className="btn btn-lg ra-alert-card-open">
              {action}
            </Link>
          </article>
        )
      })}

      {controls && shown.map((alert) => <ControlCard key={alert.id} alert={alert} />)}

      {controls && control.alerts.length === 0 && (
        <div className="ra-home-idle">
          <div className="ra-home-idle-head">
            <span className="ra-home-idle-icon" aria-hidden="true">
              <Icon name="alertTriangle" size={22} />
            </span>
            <div>
              <h2 className="ra-home-idle-title">Alertas Regionales</h2>
              <p className="ra-home-idle-text">No hay convocatorias activas.</p>
            </div>
          </div>
          <div className="ra-home-actions">
            <Link to={`${ALERTS_PATH}/nueva`} className="btn btn-primary">
              Iniciar convocatoria
            </Link>
            {canDrill && (
              <Link to={`${ALERTS_PATH}/simulacro-rapido`} className="btn btn-outlined">
                Iniciar simulacro rápido
              </Link>
            )}
            <Link to={ALERTS_PATH} className="btn btn-ghost">
              Convocatorias activas
            </Link>
            <Link to={`${ALERTS_PATH}?ver=historial`} className="btn btn-ghost">
              Historial
            </Link>
          </div>
        </div>
      )}

      {controls && control.alerts.length > 0 && (
        <div className="ra-home-actions ra-home-actions-bar">
          <Link to={`${ALERTS_PATH}/nueva`} className="btn btn-outlined btn-sm">
            Iniciar convocatoria
          </Link>
          {canDrill && (
            <Link to={`${ALERTS_PATH}/simulacro-rapido`} className="btn btn-outlined btn-sm">
              Iniciar simulacro rápido
            </Link>
          )}
          <Link to={ALERTS_PATH} className="btn btn-ghost btn-sm">
            {hidden > 0 ? `Ver las ${control.alerts.length} convocatorias abiertas` : 'Convocatorias activas'}
          </Link>
          <Link to={`${ALERTS_PATH}?ver=historial`} className="btn btn-ghost btn-sm">
            Historial
          </Link>
        </div>
      )}
    </section>
  )
}
