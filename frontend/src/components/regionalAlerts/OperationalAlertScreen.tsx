import type { RefObject } from 'react'
import { Icon } from '../ui/Icon'
import { AlertFacts } from './AlertFacts'
import type { ActiveAlertItem } from '../../lib/api/regionalAlerts'
import type { ConnectionState } from '../../hooks/regionalAlertsContext'
import { DRILL_BANNER, formatClock, formatElapsed, levelLabel, stationStateLabel } from '../../lib/regionalAlerts'
import { OFFLINE_NOTICE, freshnessLabel, toneOf } from '../../lib/alertGate'
import type { GateTone } from '../../lib/alertGate'

// Pantalla operativa de una alerta: lo que la persona ve a pantalla completa cuando la puerta (RegionalAlertGate) detecta una
// alerta que todavía no confirmó. Solo dibuja: la decisión de cuándo aparece, el sonido y las llamadas al servidor están en la puerta.
//
// Estructura (se mantiene en vertical, horizontal y con zoom): cabecera fija (nivel, código, tipo, hora, conexión), leyenda
// permanente de simulacro si corresponde, cuerpo con desplazamiento propio (lugar, referencia, mapa, mensaje operativo, estado,
// otras alertas pendientes) y acciones fijas abajo. Ningún aviso de audio, animación o actualización cambia de lugar a los botones:
// lo que cambia de tamaño está dentro del cuerpo, y los botones nunca salen de la pantalla.

function headline(item: ActiveAlertItem): string {
  const tone = toneOf(item)
  if (tone === 'return') return 'Convocatoria levantada'
  const level = tone === 'red' ? 'ALERTA ROJA' : 'ALERTA AMARILLA'
  return item.kind === 'simulacro' ? `SIMULACRO · ${level}` : level
}

function subtitleOf(item: ActiveAlertItem, tone: GateTone): string {
  if (tone === 'return') return 'Convocatoria levantada. Confirme retorno a su jurisdicción.'
  if (tone === 'red') return item.direct_red ? 'Movilización: confirmá la recepción y registrá los recursos con que salís.' : 'Movilización: confirmá la recepción y salí con la unidad.'
  return 'Preparación: confirmá la recepción y registrá tus recursos.'
}

export type AudioHint = 'ready' | 'locked' | 'disabled'

interface Props {
  item: ActiveAlertItem
  // Pendientes en total (con ésta) y las demás, para elegir otra.
  total: number
  position: number
  others: ActiveAlertItem[]
  receiver: string | undefined
  now: number
  audio: AudioHint
  connection: ConnectionState
  lastUpdateAt: number | null
  busy: boolean
  error: string | null
  dialogRef: RefObject<HTMLDivElement>
  actionRef: RefObject<HTMLButtonElement>
  onConfirm: () => void
  onOpen: () => void
  onLater: () => void
  onPick: (alertStationId: string) => void
}

export function OperationalAlertScreen({ item, total, position, others, receiver, now, audio, connection, lastUpdateAt, busy, error, dialogRef, actionRef, onConfirm, onOpen, onLater, onPick }: Props) {
  const tone = toneOf(item)
  const red = tone === 'red'
  const returning = tone === 'return'
  const drill = item.kind === 'simulacro'
  const confirmLabel = red ? 'Confirmar recepción de la alerta roja' : 'Recibir y preparar recursos'
  const issued = item.issued_at ? ` · emitida a las ${formatClock(item.issued_at)}` : ''

  return (
    <div ref={dialogRef} role="alertdialog" aria-modal="true" aria-labelledby="ra-overlay-title" aria-describedby="ra-overlay-sub" className={`ra-overlay ra-overlay-${tone}`} data-tone={tone}>
      <div className="ra-ov-frame">
        <header className="ra-ov-head">
          <span className="ra-overlay-icon" aria-hidden="true">
            <Icon name="alertTriangle" size={36} />
          </span>
          <div className="ra-ov-heads">
            <p className="ra-overlay-code">
              {item.code} · {drill ? 'Simulacro' : 'Convocatoria real'}
              {issued}
            </p>
            <h2 id="ra-overlay-title" className="ra-overlay-title">
              {headline(item)}
            </h2>
            <p className={`ra-ov-status${connection === 'ok' ? '' : ' is-warn'}`} role="status">
              {freshnessLabel(connection, lastUpdateAt, now)}
            </p>
          </div>
          {total > 1 && (
            <span className="ra-ov-count" aria-label={`Alerta ${position} de ${total}`}>
              {position}/{total}
            </span>
          )}
        </header>
        {drill && (
          <div className="ra-drill-banner ra-ov-drill" role="note">
            {DRILL_BANNER}
          </div>
        )}
        <div className="ra-ov-body">
          {connection === 'offline' && (
            <p className="ra-ov-offline" role="alert">
              {OFFLINE_NOTICE}
            </p>
          )}
          <p id="ra-overlay-sub" className="ra-overlay-sub">
            {subtitleOf(item, tone)}
          </p>
          <p className="ra-overlay-meta">
            <strong>{item.station_name}</strong>
            {receiver ? ` · Receptor: ${receiver}` : ''}
          </p>
          <p className="ra-overlay-meta">
            {stationStateLabel(item.state, item.level)} · {levelLabel(item.level)} desde las {formatClock(item.level_since)} (hace {formatElapsed(item.level_since, now)})
          </p>
          <AlertFacts
            description={item.description}
            collaboration={item.collaboration_needed}
            requestingStation={item.requesting_station_name}
            referencePoint={item.reference_point}
            locationUrl={item.location_url}
            latitude={item.latitude}
            longitude={item.longitude}
            instructions={item.general_instructions}
            redInstructions={red ? item.red_instructions : null}
          />
          {others.length > 0 && (
            <section className="ra-ov-others" aria-label="Otras alertas pendientes">
              <h3 className="ra-ov-others-title">Otras alertas pendientes ({others.length})</h3>
              <ul>
                {others.map((other) => (
                  <li key={other.alert_station_id}>
                    <button type="button" className={`ra-ov-other is-${toneOf(other)}`} onClick={() => onPick(other.alert_station_id)}>
                      <strong>{headline(other)}</strong>
                      <span>
                        {other.station_name} · {other.code}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {audio === 'locked' && (
            <p className="ra-overlay-audio" role="status">
              <Icon name="volume" size={16} /> El sonido se activa cuando tocás la pantalla.
            </p>
          )}
          {audio === 'disabled' && (
            <p className="ra-overlay-audio" role="status">
              <Icon name="volume" size={16} /> El sonido de las alertas está apagado en Mi perfil y ajustes. Seguís recibiendo la notificación del sistema.
            </p>
          )}
          <p className="ra-overlay-foot">La confirmación queda registrada con tu nombre, la hora del servidor y el cuartel.</p>
        </div>
        <footer className="ra-ov-actions">
          {error && (
            <p className="field-error ra-ov-error" role="alert">
              {error}
            </p>
          )}
          {returning ? (
            <button ref={actionRef} type="button" className="btn btn-primary btn-lg ra-big" onClick={onOpen}>
              Abrir y confirmar el retorno
            </button>
          ) : (
            <>
              <button ref={actionRef} type="button" className="btn btn-primary btn-lg ra-big ra-ov-primary" onClick={onConfirm} disabled={busy}>
                {busy ? 'Confirmando…' : confirmLabel}
              </button>
              <div className="ra-ov-secondary">
                <button type="button" className="btn btn-outlined" onClick={onOpen} disabled={busy}>
                  Abrir la convocatoria
                </button>
                {!red && (
                  <button type="button" className="btn btn-ghost" onClick={onLater} disabled={busy}>
                    Recordármelo en 1 minuto
                  </button>
                )}
              </div>
            </>
          )}
        </footer>
      </div>
    </div>
  )
}
