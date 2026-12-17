import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { Icon } from '../ui/Icon'
import { AlertFacts } from './AlertFacts'
import { useDialogFocus } from '../../hooks/useDialogFocus'
import { useRegionalAlerts } from '../../hooks/useRegionalAlerts'
import { useAuth } from '../../hooks/useAuth'
import { acknowledgeAlert, markAlertSeen } from '../../lib/api/regionalAlerts'
import type { ActiveAlertItem } from '../../lib/api/regionalAlerts'
import { describeSupabaseError } from '../../lib/api/errors'
import { DRILL_BANNER, alertPath, formatClock, formatElapsed, levelLabel, stationStateLabel } from '../../lib/regionalAlerts'
import { isAlertAudioReady, playDoneTone, startAlertSound, stopAlertSound, unlockAlertAudio } from '../../lib/alertSound'
import { closeStaleAlertNotifications } from '../../lib/alertNotifications'

// Aviso dentro de la aplicación. Ocupa toda la pantalla, por encima de todo, mientras haya una alerta que la persona todavía no
// confirmó (o una unidad en movimiento cuya convocatoria se levantó y falta confirmar el retorno).
//   - Roja: roja a pantalla completa, sin "más tarde": se confirma, o se abre la convocatoria (donde está la misma confirmación).
//   - Amarilla: ámbar a pantalla completa; se puede dejar para un minuto después, pero el indicador del encabezado y el bloque del
//     Inicio siguen a la vista y los avisos push se siguen repitiendo cada 60 segundos hasta confirmar.
//   - Varias a la vez: se muestra primero la más urgente y las demás quedan listadas abajo para consultarlas; ninguna se pierde.
// El sonido y la vibración son locales y NUNCA condicionan la confirmación: si el navegador no los permite, el botón funciona igual.
// Que esto aparezca NO reemplaza a los avisos push: la aplicación puede estar cerrada, y para eso están ellos.

const SNOOZE_MS = 60_000

function priority(item: ActiveAlertItem): number {
  if (item.needs_confirmation && item.level === 'roja') return 0
  if (item.needs_return) return 1
  if (item.needs_confirmation) return 2
  return 3
}

type Tone = 'red' | 'yellow' | 'return'

function toneOf(item: ActiveAlertItem): Tone {
  if (item.needs_return && !item.needs_confirmation) return 'return'
  return item.level === 'roja' ? 'red' : 'yellow'
}

function headline(item: ActiveAlertItem): string {
  const tone = toneOf(item)
  if (tone === 'return') return 'Convocatoria levantada'
  return tone === 'red' ? 'ALERTA ROJA' : 'ALERTA AMARILLA'
}

// El color de la barra de estado del teléfono acompaña a la alerta mientras está a la vista (con la aplicación instalada).
function useStatusBarColor(active: boolean, tone: Tone | null) {
  useEffect(() => {
    if (!active || !tone) return
    const meta = document.querySelector('meta[name="theme-color"]')
    if (!meta) return
    const previous = meta.getAttribute('content') ?? ''
    const token = tone === 'yellow' ? '--alert-yellow' : tone === 'return' ? '--color-info' : '--alert-red'
    const color = window.getComputedStyle(document.documentElement).getPropertyValue(token).trim()
    if (color) meta.setAttribute('content', color)
    return () => {
      meta.setAttribute('content', previous)
    }
  }, [active, tone])
}

export function AlertOverlay() {
  const { profile } = useAuth()
  const { attention, refresh } = useRegionalAlerts()
  const location = useLocation()
  const navigate = useNavigate()
  const [snoozed, setSnoozed] = useState<Record<string, number>>({})
  const [now, setNow] = useState(() => Date.now())
  const [audioReady, setAudioReady] = useState(() => isAlertAudioReady())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  // Confirmadas desde esta pantalla: se ocultan enseguida, sin esperar a que la consulta vuelva (o si la red se corta justo después).
  const [confirmedHere, setConfirmedHere] = useState<Set<string>>(() => new Set())
  const seen = useRef<Set<string>>(new Set())
  const dialogRef = useRef<HTMLDivElement>(null)
  const actionRef = useRef<HTMLButtonElement>(null)

  // La primera vez que la persona toca o teclea en la sesión, el navegador habilita el sonido. El cartel "El sonido se activa cuando
  // tocás la pantalla" recién se quita cuando el toque TERMINA (click): si se quitara al apoyar el dedo, el contenido se correría
  // bajo el dedo y el primer toque sobre un botón del aviso se perdería.
  useEffect(() => {
    if (!profile) return
    const unlock = () => unlockAlertAudio()
    const settle = () => {
      unlockAlertAudio()
      setAudioReady(isAlertAudioReady())
    }
    window.addEventListener('pointerdown', unlock, { passive: true })
    window.addEventListener('click', settle, { passive: true })
    window.addEventListener('keydown', settle)
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('click', settle)
      window.removeEventListener('keydown', settle)
    }
  }, [profile])

  // Las alertas que hoy piden algo, de la más urgente a la menos. Una alerta que ya no figura en la consulta se va sola (se
  // levantó, la confirmó otra persona...), y también lo que ya no la requiere.
  const queue = useMemo(() => {
    return [...attention]
      .filter((item) => !(confirmedHere.has(item.alert_station_id) && !item.needs_return))
      .sort((a, b) => priority(a) - priority(b) || a.level_since.localeCompare(b.level_since))
      .filter((item) => {
        // En la propia pantalla de esa convocatoria no se superpone nada: ahí está la confirmación.
        if (location.pathname.startsWith(`/alertas-regionales/${item.alert_id}`)) return false
        const until = snoozed[item.alert_station_id]
        // Una roja sin confirmar no se pospone nunca.
        if (until && until > now && !(item.level === 'roja' && item.needs_confirmation)) return false
        return true
      })
  }, [attention, confirmedHere, location.pathname, snoozed, now])

  const current = queue.find((item) => item.alert_station_id === picked) ?? queue[0] ?? null
  const others = current ? queue.filter((item) => item !== current) : []
  const position = current ? queue.indexOf(current) + 1 : 0

  const visible = current !== null
  useDialogFocus(dialogRef, () => undefined, actionRef, visible)
  useStatusBarColor(visible, current ? toneOf(current) : null)

  // Reloj de la pantalla (tiempo transcurrido, fin de las pospuestas) mientras haya algo a la vista o pospuesto.
  useEffect(() => {
    if (attention.length === 0) return
    const handle = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(handle)
  }, [attention.length])

  // Sonido: solo mientras el aviso está a la vista. Cada nivel suena distinto; el retorno suena suave (como una amarilla). Al
  // confirmar, levantarse la convocatoria o desaparecer la alerta, `current` queda vacío y el sonido y la vibración se detienen.
  const soundKind = current ? (current.needs_confirmation ? current.level : 'amarilla') : null
  useEffect(() => {
    if (!soundKind) {
      stopAlertSound()
      return
    }
    startAlertSound(soundKind)
    return () => stopAlertSound()
  }, [soundKind, current?.alert_station_id, audioReady])

  // Se avisa a la base que el aviso llegó a la pantalla de la persona (no es confirmar: es "lo vio abierto").
  useEffect(() => {
    if (!current || !current.needs_confirmation) return
    if (seen.current.has(current.alert_station_id)) return
    seen.current.add(current.alert_station_id)
    void markAlertSeen(current.alert_station_id).catch(() => undefined)
  }, [current])

  useEffect(() => {
    setError(null)
  }, [current?.alert_station_id])

  if (!current) return null
  const item = current
  const tone = toneOf(item)
  const red = tone === 'red'
  const returning = tone === 'return'
  const drill = item.kind === 'simulacro'
  const subtitle = returning
    ? 'Convocatoria levantada. Confirme retorno a su jurisdicción.'
    : red
      ? item.direct_red
        ? 'Movilización: confirmá la recepción y registrá los recursos con que salís.'
        : 'Movilización: confirmá la recepción y salí con la unidad.'
      : 'Preparación: confirmá la recepción y registrá tus recursos.'
  const receiver = profile?.full_name?.trim()

  async function confirm() {
    setBusy(true)
    setError(null)
    try {
      unlockAlertAudio()
      await acknowledgeAlert(item.alert_station_id)
      // Confirmada: se detiene la señal local, se saca de la lista y se cierran los avisos de la barra de este aparato.
      stopAlertSound()
      playDoneTone()
      setConfirmedHere((prev) => new Set(prev).add(item.alert_station_id))
      void closeStaleAlertNotifications(new Set(attention.filter((other) => other !== item).map((other) => other.alert_station_id)))
      void refresh()
      navigate(alertPath(item.alert_id, item.alert_station_id))
    } catch (err) {
      setError(describeSupabaseError(err, 'No pudimos confirmar la recepción. Intentá de nuevo.'))
    } finally {
      setBusy(false)
    }
  }

  function open() {
    stopAlertSound()
    navigate(alertPath(item.alert_id, item.alert_station_id))
  }

  function later() {
    setSnoozed((prev) => ({ ...prev, [item.alert_station_id]: Date.now() + SNOOZE_MS }))
  }

  const confirmLabel = red ? 'Confirmar recepción de la alerta roja' : 'Recibir y preparar recursos'

  return createPortal(
    <div ref={dialogRef} role="alertdialog" aria-modal="true" aria-labelledby="ra-overlay-title" aria-describedby="ra-overlay-sub" className={`ra-overlay ra-overlay-${tone}`}>
      <div className="ra-ov-frame">
        <header className="ra-ov-head">
          <span className="ra-overlay-icon" aria-hidden="true">
            <Icon name="alertTriangle" size={36} />
          </span>
          <div className="ra-ov-heads">
            <p className="ra-overlay-code">
              {item.code} · {drill ? 'Simulacro' : 'Convocatoria real'}
            </p>
            <h2 id="ra-overlay-title" className="ra-overlay-title">
              {headline(item)}
            </h2>
          </div>
          {queue.length > 1 && (
            <span className="ra-ov-count" aria-label={`Alerta ${position} de ${queue.length}`}>
              {position}/{queue.length}
            </span>
          )}
        </header>
        {drill && (
          <div className="ra-drill-banner ra-ov-drill" role="note">
            {DRILL_BANNER}
          </div>
        )}
        <div className="ra-ov-body">
          <p id="ra-overlay-sub" className="ra-overlay-sub">
            {subtitle}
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
                    <button type="button" className={`ra-ov-other is-${toneOf(other)}`} onClick={() => setPicked(other.alert_station_id)}>
                      <strong>{headline(other)}</strong>
                      <span>
                        {other.station_name} · {other.code}
                        {other.kind === 'simulacro' ? ' · Simulacro' : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!audioReady && (
            <p className="ra-overlay-audio" role="status">
              <Icon name="volume" size={16} /> El sonido se activa cuando tocás la pantalla.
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
            <button ref={actionRef} type="button" className="btn btn-primary btn-lg ra-big" onClick={open}>
              Abrir y confirmar el retorno
            </button>
          ) : (
            <>
              <button ref={actionRef} type="button" className="btn btn-primary btn-lg ra-big ra-ov-primary" onClick={confirm} disabled={busy}>
                {busy ? 'Confirmando…' : confirmLabel}
              </button>
              <div className="ra-ov-secondary">
                <button type="button" className="btn btn-outlined" onClick={open} disabled={busy}>
                  Abrir la convocatoria
                </button>
                {!red && (
                  <button type="button" className="btn btn-ghost" onClick={later} disabled={busy}>
                    Recordármelo en 1 minuto
                  </button>
                )}
              </div>
            </>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  )
}
