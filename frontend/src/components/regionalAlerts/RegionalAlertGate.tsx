import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { OperationalAlertScreen } from './OperationalAlertScreen'
import type { AudioHint } from './OperationalAlertScreen'
import { useDialogFocus } from '../../hooks/useDialogFocus'
import { useRegionalAlerts } from '../../hooks/useRegionalAlerts'
import { useAuth } from '../../hooks/useAuth'
import { acknowledgeAlert, markAlertSeen } from '../../lib/api/regionalAlerts'
import { describeSupabaseError } from '../../lib/api/errors'
import { alertPath } from '../../lib/regionalAlerts'
import { SNOOZE_MS, buildGateQueue, isOnOwnAlertRoute, pickCurrent, soundLevelOf, toneOf } from '../../lib/alertGate'
import type { GateTone } from '../../lib/alertGate'
import { ALERT_SOUND_OPTION_EVENT, isAlertAudioReady, isAlertSoundEnabled, playDoneTone, startAlertSound, stopAlertSound, unlockAlertAudio } from '../../lib/alertSound'
import { closeStaleAlertNotifications } from '../../lib/alertNotifications'
import { describeGateDecision, diag } from '../../lib/alertDiagnostics'
import { holdSwAutoApply } from '../../lib/swUpdate'

// Puerta global de Alertas Regionales. Es la ÚNICA capa que decide si hay que atravesar una alerta antes de seguir usando SIGER4:
// se monta una sola vez, en la raíz de la aplicación autenticada (App.tsx), por encima de todas las pantallas, y no depende de
// ninguna otra (ni del Inicio, ni de la campanita de notificaciones, ni de abrir la convocatoria).
//
// Mira lo que el proveedor (RegionalAlertsProvider) consulta —al abrir, al iniciar o recuperar la sesión, al volver de segundo
// plano, al recuperar la red, al llegar un aviso del sistema, por tiempo real y, de respaldo, por consulta periódica— y, mientras
// quede una alerta sin confirmar, muestra a pantalla completa la pantalla operativa (OperationalAlertScreen):
//   - Roja antes que amarilla; a igual nivel, real antes que simulacro (lib/alertGate.ts). Las demás quedan listadas abajo.
//   - Roja: no se pospone; se confirma, o se abre la convocatoria (donde está la misma confirmación).
//   - Amarilla: se puede dejar un minuto; los avisos del sistema siguen repitiéndose cada 60 s hasta confirmar.
//   - No se muestra lo ya confirmado, levantado o finalizado, ni se reabre una alerta ya atendida.
//   - Si la persona abre la convocatoria desde esta pantalla ("Abrir la convocatoria"), dentro de ella no se superpone nada: ahí está
//     la misma confirmación. Entrar por otro camino (tocar el aviso del sistema, un enlace) no exime: aparece la pantalla operativa.
// El fondo queda bloqueado (inert: ni toques ni teclado ni lector de pantalla llegan a las pantallas comunes) hasta confirmar o
// abrir la convocatoria.
// El sonido y la vibración son locales y NUNCA condicionan la confirmación: si el navegador no los permite, el botón funciona igual.
// Que esto aparezca NO reemplaza a los avisos push: la aplicación puede estar cerrada, y para eso están ellos.

// El color de la barra de estado del teléfono acompaña a la alerta mientras está a la vista (con la aplicación instalada).
function useStatusBarColor(active: boolean, tone: GateTone | null) {
  useEffect(() => {
    if (!active || !tone) return
    const meta = document.querySelector('meta[name="theme-color"]')
    if (!meta) return
    const previous = meta.getAttribute('content') ?? ''
    const token = tone === 'yellow' ? '--alert-yellow' : tone === 'return' ? '--color-info' : '--alert-red'
    const color = window.getComputedStyle(document.documentElement).getPropertyValue(token).trim()
    if (color) {
      meta.setAttribute('content', color)
      // Marca para que el cambio de tema (useTheme) no pise este color mientras la alerta está a la vista.
      meta.setAttribute('data-alert', '')
    }
    return () => {
      meta.removeAttribute('data-alert')
      meta.setAttribute('content', previous)
    }
  }, [active, tone])
}

// Mientras la pantalla operativa está a la vista, la aplicación de atrás no recibe toques, teclado ni foco: el portal vive fuera de #root.
function useBlockBackground(active: boolean) {
  useEffect(() => {
    if (!active) return
    const root = document.getElementById('root')
    if (!root) return
    root.setAttribute('inert', '')
    root.setAttribute('aria-hidden', 'true')
    return () => {
      root.removeAttribute('inert')
      root.removeAttribute('aria-hidden')
    }
  }, [active])
}

export function RegionalAlertGate() {
  const { profile } = useAuth()
  const { attention, refresh, connection, lastUpdateAt } = useRegionalAlerts()
  const location = useLocation()
  const navigate = useNavigate()
  const [snoozed, setSnoozed] = useState<Record<string, number>>({})
  const [now, setNow] = useState(() => Date.now())
  const [audioReady, setAudioReady] = useState(() => isAlertAudioReady())
  const [soundOn, setSoundOn] = useState(() => isAlertSoundEnabled())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  // Convocatoria abierta desde esta pantalla (alert_id). Se olvida al salir de ella.
  const [opened, setOpened] = useState<string | null>(null)
  const wasInside = useRef(false)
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
    const option = () => setSoundOn(isAlertSoundEnabled())
    window.addEventListener('pointerdown', unlock, { passive: true })
    window.addEventListener('click', settle, { passive: true })
    window.addEventListener('keydown', settle)
    window.addEventListener(ALERT_SOUND_OPTION_EVENT, option)
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('click', settle)
      window.removeEventListener('keydown', settle)
      window.removeEventListener(ALERT_SOUND_OPTION_EVENT, option)
    }
  }, [profile])

  // Al salir de la convocatoria que se abrió desde acá, deja de estar exenta. Solo se compara después de haber entrado (la navegación
  // tarda un instante en reflejarse en la ruta).
  useEffect(() => {
    if (!opened) {
      wasInside.current = false
      return
    }
    if (isOnOwnAlertRoute(location.pathname, opened)) wasInside.current = true
    else if (wasInside.current) {
      wasInside.current = false
      setOpened(null)
    }
  }, [location.pathname, opened])

  // Sin sesión no hay alertas: la puerta no muestra nada (ni en el ingreso ni en pantallas públicas).
  const signedIn = profile !== null
  const queue = useMemo(
    () => (signedIn ? buildGateQueue(attention, { pathname: location.pathname, snoozed, now, confirmed: confirmedHere, opened }) : []),
    [signedIn, attention, location.pathname, snoozed, now, confirmedHere, opened],
  )
  const current = pickCurrent(queue, picked)
  const others = current ? queue.filter((item) => item !== current) : []
  const position = current ? queue.indexOf(current) + 1 : 0

  const visible = current !== null
  useDialogFocus(dialogRef, () => undefined, actionRef, visible)
  useStatusBarColor(visible, current ? toneOf(current) : null)
  useBlockBackground(visible)

  // Reloj de la pantalla (tiempo transcurrido, frescura, fin de las pospuestas) mientras haya algo a la vista o pospuesto.
  useEffect(() => {
    if (attention.length === 0) return
    const handle = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(handle)
  }, [attention.length])

  // Sonido: solo mientras la alerta está a la vista. Cada nivel suena distinto; el retorno suena suave (como una amarilla). Al
  // confirmar, levantarse la convocatoria o desaparecer la alerta, `current` queda vacío y el sonido y la vibración se detienen.
  // No se reinicia con cada actualización: depende solo del nivel y de la alerta que se está mostrando.
  const soundLevel = soundLevelOf(current)
  const currentStation = current?.alert_station_id ?? null
  useEffect(() => {
    if (!soundLevel) {
      stopAlertSound()
      return
    }
    startAlertSound(soundLevel)
    return () => stopAlertSound()
  }, [soundLevel, currentStation])

  // Se avisa a la base que la alerta llegó a la pantalla de la persona (no es confirmar: es "la vio abierta").
  useEffect(() => {
    if (!current || !current.needs_confirmation) return
    if (seen.current.has(current.alert_station_id)) return
    seen.current.add(current.alert_station_id)
    void markAlertSeen(current.alert_station_id).catch(() => undefined)
  }, [current])

  useEffect(() => {
    setError(null)
  }, [currentStation])

  // Con una alerta que atender a la vista no se activa sola una versión nueva (recargaría la pantalla en pleno aviso).
  const hasAttention = attention.length > 0
  useEffect(() => {
    holdSwAutoApply(hasAttention)
    return () => holdSwAutoApply(false)
  }, [hasAttention])

  // Motivo de lo que la puerta decidió, para el diagnóstico de Recepción de alertas (por qué se mostró, o por qué no, una alerta).
  useEffect(() => {
    if (!signedIn) return
    diag.decision(describeGateDecision({ attention, queue, current, snoozed, confirmed: confirmedHere, opened, now }))
  }, [signedIn, attention, queue, current, snoozed, confirmedHere, opened, now])

  if (!current) return null
  const item = current
  const audio: AudioHint = !soundOn ? 'disabled' : audioReady ? 'ready' : 'locked'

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
      void refresh('manual')
      navigate(alertPath(item.alert_id, item.alert_station_id))
    } catch (err) {
      setError(describeSupabaseError(err, 'No pudimos confirmar la recepción. Intentá de nuevo.'))
    } finally {
      setBusy(false)
    }
  }

  function open() {
    stopAlertSound()
    setOpened(item.alert_id)
    navigate(alertPath(item.alert_id, item.alert_station_id))
  }

  function later() {
    setSnoozed((prev) => ({ ...prev, [item.alert_station_id]: Date.now() + SNOOZE_MS }))
  }

  return createPortal(
    <OperationalAlertScreen
      item={item}
      total={queue.length}
      position={position}
      others={others}
      receiver={profile?.full_name?.trim()}
      now={now}
      audio={audio}
      connection={connection}
      lastUpdateAt={lastUpdateAt}
      busy={busy}
      error={error}
      dialogRef={dialogRef}
      actionRef={actionRef}
      onConfirm={confirm}
      onOpen={open}
      onLater={later}
      onPick={setPicked}
    />,
    document.body,
  )
}
