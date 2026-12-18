import { useEffect, useState } from 'react'
import { Icon } from '../ui/Icon'
import { useAuth } from '../../hooks/useAuth'
import { useRegionalAlerts } from '../../hooks/useRegionalAlerts'
import { usePushNotifications } from '../../hooks/usePushNotifications'
import { readLastPushDiagnostic } from '../../lib/pushDiagnosticLocal'
import type { PushDiagnosticRecord } from '../../lib/pushDiagnosticLocal'
import { ALERT_SOUND_OPTION_EVENT, isAlertAudioReady, isAlertSoundEnabled, setAlertSoundEnabled, startAlertSound, stopAlertSound, unlockAlertAudio } from '../../lib/alertSound'
import { formatElapsed } from '../../lib/regionalAlerts'
import { AlertReceptionTechnical } from './AlertReceptionTechnical'

// Diagnóstico simple de la recepción de alertas en ESTE aparato (Mi perfil y ajustes). Responde, sin términos técnicos, a "¿me va a
// llegar una alerta?": permiso de notificaciones, si el aparato está registrado para recibir avisos con la aplicación cerrada, qué
// tan al día está la consulta de alertas, cuál fue la última notificación que llegó y si el sonido dentro de la aplicación está
// activo. Lo que SIGER4 no controla (volumen, silencio, "No molestar", sonido del canal) se dice tal cual: es del teléfono.

type Tone = 'ok' | 'warn' | 'bad'

interface Row {
  label: string
  value: string
  tone: Tone
}

const TONE_ICON: Record<Tone, 'check' | 'alertTriangle'> = { ok: 'check', warn: 'alertTriangle', bad: 'alertTriangle' }

function permissionRow(permission: NotificationPermission | null): Row {
  if (permission === null) return { label: 'Permiso de notificaciones', value: 'Este navegador no permite notificaciones del sistema.', tone: 'bad' }
  if (permission === 'granted') return { label: 'Permiso de notificaciones', value: 'Concedido.', tone: 'ok' }
  if (permission === 'denied') return { label: 'Permiso de notificaciones', value: 'Bloqueado. Habilitalo desde los ajustes del navegador o de la aplicación instalada.', tone: 'bad' }
  return { label: 'Permiso de notificaciones', value: 'Todavía no lo decidiste. Activá las notificaciones push más abajo.', tone: 'warn' }
}

export function AlertReceptionCard() {
  const { profile } = useAuth()
  const { lastUpdateAt, connection, realtime, access } = useRegionalAlerts()
  const push = usePushNotifications(profile?.id)
  const [last, setLast] = useState<PushDiagnosticRecord | null>(null)
  const [soundOn, setSoundOn] = useState(() => isAlertSoundEnabled())
  const [audioReady, setAudioReady] = useState(() => isAlertAudioReady())
  const [testing, setTesting] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let alive = true
    void readLastPushDiagnostic().then((record) => {
      if (alive) setLast(record)
    })
    const tick = window.setInterval(() => setNow(Date.now()), 5000)
    const option = () => setSoundOn(isAlertSoundEnabled())
    window.addEventListener(ALERT_SOUND_OPTION_EVENT, option)
    return () => {
      alive = false
      window.clearInterval(tick)
      window.removeEventListener(ALERT_SOUND_OPTION_EVENT, option)
    }
  }, [])

  useEffect(
    () => () => {
      stopAlertSound()
    },
    [],
  )

  if (!access.has_access) return null

  const rows: Row[] = [permissionRow(push.permission)]

  if (push.status === 'unsupported') rows.push({ label: 'Avisos con la aplicación cerrada', value: 'No disponibles en este navegador. Instalá SIGER4 desde un navegador compatible.', tone: 'bad' })
  else if (push.status === 'unconfigured') rows.push({ label: 'Avisos con la aplicación cerrada', value: 'Todavía no están configurados en el sistema.', tone: 'bad' })
  else if (push.checking || push.diagnostic === null) rows.push({ label: 'Avisos con la aplicación cerrada', value: 'Comprobando…', tone: 'warn' })
  else if (push.diagnostic === 'active') rows.push({ label: 'Avisos con la aplicación cerrada', value: 'Este aparato está registrado y recibe avisos aunque SIGER4 esté cerrado.', tone: 'ok' })
  else if (push.diagnostic === 'stale') rows.push({ label: 'Avisos con la aplicación cerrada', value: 'El registro de este aparato dejó de ser válido. Reactivalo en "Notificaciones push".', tone: 'bad' })
  else rows.push({ label: 'Avisos con la aplicación cerrada', value: 'Este aparato no está registrado: sin la aplicación abierta no te llegará ninguna alerta. Activalo en "Notificaciones push".', tone: 'bad' })

  const updated = lastUpdateAt === null ? 'todavía no se consultó' : `hace ${formatElapsed(new Date(lastUpdateAt).toISOString(), now)}`
  rows.push({
    label: 'Estado de las alertas en esta pantalla',
    value:
      connection === 'offline'
        ? 'Sin conexión: no se pueden ver ni confirmar alertas hasta recuperarla.'
        : connection === 'degraded'
          ? `Conexión inestable. Última actualización ${updated}.`
          : `Conectado. Última actualización ${updated}${realtime === 'ok' ? ' (cambios en vivo activos)' : ' (consulta cada pocos segundos)'}.`,
    tone: connection === 'ok' ? 'ok' : 'warn',
  })

  rows.push({
    label: 'Última notificación recibida en este aparato',
    value: last ? `${last.notification_title ?? 'Sin título'}, ${formatElapsed(last.push_event_received_at, now)} atrás${last.show_notification_succeeded ? '.' : ' (no se pudo mostrar).'}` : 'Ninguna todavía en este aparato.',
    tone: last && !last.show_notification_succeeded ? 'bad' : 'ok',
  })

  rows.push({
    label: 'Sonido dentro de la aplicación',
    value: soundOn ? 'Activo cuando una alerta aparece en pantalla (por el volumen de multimedia).' : 'Apagado: la alerta se ve y vibra, pero no suena dentro de la aplicación.',
    tone: soundOn ? 'ok' : 'warn',
  })

  const permissionText = rows[0].value
  const pushText = rows[1].value
  const showTechnical = access.is_informatica || access.can_control

  function toggleSound(next: boolean) {
    unlockAlertAudio()
    setAlertSoundEnabled(next)
    setSoundOn(next)
    setAudioReady(isAlertAudioReady())
  }

  function testSound() {
    unlockAlertAudio()
    setAudioReady(isAlertAudioReady())
    setTesting(true)
    startAlertSound('amarilla')
    window.setTimeout(() => {
      stopAlertSound()
      setTesting(false)
    }, 2600)
  }

  return (
    <>
      <div className="section-header">
        <h2 className="section-title">Recepción de alertas</h2>
      </div>
      <section className="card-solid ra-reception" aria-label="Recepción de alertas en este aparato">
        <p className="ra-reception-intro">Así está este aparato para recibir una alerta regional. Revisalo antes de un simulacro.</p>
        <ul className="ra-reception-list">
          {rows.map((row) => (
            <li key={row.label} className={`ra-reception-row is-${row.tone}`}>
              <span className="ra-reception-icon" aria-hidden="true">
                <Icon name={TONE_ICON[row.tone]} size={16} />
              </span>
              <span className="ra-reception-text">
                <strong>{row.label}</strong>
                <span>{row.value}</span>
              </span>
            </li>
          ))}
        </ul>
        <div className="ra-reception-actions">
          <label className="ra-reception-toggle">
            <input type="checkbox" checked={soundOn} onChange={(event) => toggleSound(event.target.checked)} />
            <span>Sonido de las alertas dentro de la aplicación</span>
          </label>
          <button type="button" className="btn btn-outlined" onClick={testSound} disabled={!soundOn || testing}>
            {testing ? 'Sonando…' : 'Probar sonido'}
          </button>
        </div>
        {!audioReady && soundOn && <p className="ra-muted">El navegador habilita el sonido después de tu primer toque en la pantalla: tocá «Probar sonido» una vez.</p>}
        <details className="ra-reception-help">
          <summary>Qué hace SIGER4 y qué depende del teléfono</summary>
          <ul>
            <li>
              <strong>Con SIGER4 abierto</strong>: la pantalla de alerta aparece sola, suena por el volumen de multimedia y vibra si el navegador lo permite.
            </li>
            <li>
              <strong>Cerrado o con el teléfono bloqueado</strong>: llega una notificación del sistema que se repite cada 60 segundos hasta confirmar. Su sonido y
              su vibración los define Android; tocarla abre SIGER4 en la convocatoria.
            </li>
            <li>
              <strong>SIGER4 no puede</strong> cambiar el volumen, saltear el modo silencio o «No molestar», elegir el sonido de la notificación ni mostrar una pantalla propia sobre el
              bloqueo.
            </li>
            <li>
              <strong>Para que suene fuerte en Android</strong>: instalá SIGER4 como aplicación; en Ajustes del teléfono → Aplicaciones → SIGER4 → Notificaciones, dejá las
              notificaciones en importancia alta con sonido y vibración y permitilas en la pantalla de bloqueo; subí el volumen de notificaciones; y, si usás «No molestar»,
              agregá SIGER4 como excepción.
            </li>
          </ul>
        </details>
        {showTechnical && <AlertReceptionTechnical permissionLabel={permissionText === 'Concedido.' ? 'Concedido' : permissionText} pushLabel={push.diagnostic === 'active' ? 'Registrada: este aparato recibe avisos con la aplicación cerrada.' : pushText} />}
      </section>
    </>
  )
}
