import { useEffect, useState } from 'react'
import { useAuth } from '../../hooks/useAuth'
import { useRegionalAlerts } from '../../hooks/useRegionalAlerts'
import { describeVersion, describeWorker, useAlertDiagnostics } from '../../lib/alertDiagnostics'
import type { PublishedVersion, WorkerInfo } from '../../lib/alertDiagnostics'
import { applySwUpdate, checkForSwUpdate, isSwUpdateAvailable } from '../../lib/swUpdate'

// Detalle técnico de la recepción de alertas en ESTE aparato. Solo lo ve quien opera las alertas o Informática (la tarjeta de Mi
// perfil y ajustes → Recepción de alertas lo muestra plegado). Sin secretos: ni claves, ni suscripciones, ni textos de convocatorias.
// Sirve para contestar, antes de un simulacro, "¿por qué a este teléfono no le apareció la pantalla?" con datos y no con
// suposiciones: qué versión corre, si hay una publicada más nueva, qué service worker lo controla, cuándo consultó por última vez,
// qué mensaje del service worker llegó y por qué la pantalla operativa se mostró o no.

function ago(at: number | null, now: number): string {
  if (at === null) return 'nunca'
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 5) return 'recién'
  if (seconds < 60) return `hace ${seconds} s`
  if (seconds < 3600) return `hace ${Math.floor(seconds / 60)} min`
  return `hace ${Math.floor(seconds / 3600)} h`
}

interface Props {
  permissionLabel: string
  pushLabel: string
}

export function AlertReceptionTechnical({ permissionLabel, pushLabel }: Props) {
  const { profile } = useAuth()
  const { access, active, attention, realtime, connection, available } = useRegionalAlerts()
  const d = useAlertDiagnostics()
  const [now, setNow] = useState(() => Date.now())
  const [published, setPublished] = useState<PublishedVersion | null | 'error'>(null)
  const [worker, setWorker] = useState<WorkerInfo>({ supported: false, controlled: false, active: false, waiting: false, installing: false })
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 5000)
    return () => window.clearInterval(tick)
  }, [])

  async function readWorker() {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      setWorker({ supported: false, controlled: false, active: false, waiting: false, installing: false })
      return
    }
    try {
      const reg = await navigator.serviceWorker.getRegistration()
      setWorker({ supported: true, controlled: Boolean(navigator.serviceWorker.controller), active: Boolean(reg?.active), waiting: Boolean(reg?.waiting) || isSwUpdateAvailable(), installing: Boolean(reg?.installing) })
    } catch {
      setWorker({ supported: true, controlled: false, active: false, waiting: false, installing: false })
    }
  }

  async function readPublished() {
    try {
      const response = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' })
      if (!response.ok) throw new Error('HTTP')
      const body = (await response.json()) as { version?: unknown; commit?: unknown }
      if (typeof body.version !== 'string') throw new Error('formato')
      setPublished({ version: body.version, commit: typeof body.commit === 'string' ? body.commit : '' })
    } catch {
      setPublished('error')
    }
  }

  useEffect(() => {
    void readWorker()
    void readPublished()
  }, [])

  async function checkNow() {
    setChecking(true)
    await checkForSwUpdate(true)
    await Promise.all([readWorker(), readPublished()])
    setChecking(false)
  }

  const version = describeVersion(__SIGER4_APP_VERSION__, published)
  const sw = describeWorker(worker)
  const scope = [access.is_informatica && 'Informática', access.is_coordinator && 'Coordinación', access.is_delegate && 'delegado', access.can_control && !access.is_informatica && !access.is_coordinator && !access.is_delegate && 'control', access.is_receiver && 'receptor']
    .filter(Boolean)
    .join(', ')
  const rows: Array<{ label: string; value: string; ok: boolean }> = [
    { label: 'Versión de SIGER4 en este aparato', value: version.text, ok: version.ok },
    { label: 'Service worker', value: sw.text, ok: sw.ok },
    { label: 'Permiso de notificaciones', value: permissionLabel, ok: permissionLabel === 'Concedido' },
    { label: 'Suscripción para avisos con la aplicación cerrada', value: pushLabel, ok: pushLabel.startsWith('Registrada') },
    { label: 'Perfil y alcance', value: `${profile?.full_name ?? 'Sin perfil'}${scope ? ` · ${scope}` : ''}`, ok: Boolean(profile) },
    { label: 'Receptor de un cuartel', value: access.is_receiver ? `Sí: ${active.length} ${active.length === 1 ? 'convocatoria vigente' : 'convocatorias vigentes'} en sus cuarteles.` : 'No es receptor de ninguna convocatoria vigente.', ok: true },
    { label: 'Última consulta de alertas', value: d.lastQueryAt === null ? 'Todavía ninguna.' : `${ago(d.lastQueryAt, now)} (${d.lastQueryReason ?? '—'}, ${d.lastQueryMs ?? 0} ms)`, ok: d.lastQueryAt !== null && connection === 'ok' },
    { label: 'Consultas de esta sesión', value: `${d.queries} hechas · ${d.failures} fallidas · ${d.timeouts} cortadas por tiempo · ${d.superseded} descartadas por llegar una más nueva`, ok: d.failures === 0 },
    { label: 'Alertas pendientes de acción', value: `${d.pendingCount} (${attention.length} en pantalla ahora)`, ok: true },
    { label: 'Último mensaje del service worker', value: d.lastSwMessage ? `${d.lastSwMessage.type}, ${ago(d.lastSwMessage.at, now)}` : 'Ninguno desde que se abrió SIGER4.', ok: true },
    { label: 'Cambios en vivo (Realtime)', value: realtime === 'ok' ? 'Conectado.' : realtime === 'down' ? 'Caído: se consulta cada pocos segundos hasta reconectar.' : 'Conectando…', ok: realtime === 'ok' },
    { label: 'Módulo en la base', value: available ? 'Disponible.' : 'La base respondió que el módulo no existe; se vuelve a probar cada minuto.', ok: available },
    { label: 'Último error', value: d.lastError ? `${d.lastError.text} (${ago(d.lastError.at, now)})` : 'Ninguno.', ok: d.lastError === null },
    { label: 'Motivo de presentación o descarte', value: d.lastDecision ? `${d.lastDecision.text} (${ago(d.lastDecision.at, now)})` : 'Todavía sin decisiones.', ok: true },
  ]

  return (
    <details className="ra-reception-help ra-reception-tech">
      <summary>Diagnóstico técnico (Informática y Coordinación)</summary>
      <ul className="ra-reception-list">
        {rows.map((row) => (
          <li key={row.label} className={`ra-tech-row is-${row.ok ? 'ok' : 'warn'}`}>
            <span className="ra-reception-text">
              <strong>{row.label}</strong>
              <span>{row.value}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="ra-reception-actions">
        <button type="button" className="btn btn-outlined" onClick={() => void checkNow()} disabled={checking}>
          {checking ? 'Comprobando…' : 'Buscar versión nueva'}
        </button>
        {worker.waiting && (
          <button type="button" className="btn btn-primary" onClick={() => applySwUpdate()}>
            Actualizar ahora
          </button>
        )}
      </div>
    </details>
  )
}
