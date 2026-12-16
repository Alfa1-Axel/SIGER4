import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { AppShell } from '../components/layout/AppShell'
import { Icon } from '../components/ui/Icon'
import { AccessDenied } from '../components/ui/AccessDenied'
import { SuccessNotice } from '../components/ui/SuccessNotice'
import { AlertModal } from '../components/regionalAlerts/AlertModal'
import { ReasonModal } from '../components/regionalAlerts/ReasonModal'
import { useRegionalAlerts } from '../hooks/useRegionalAlerts'
import {
  fetchAlerts,
  fetchMyHistory,
  fetchReportAccessList,
  grantReportAccess,
  rejectReportAccess,
  requestReportAccess,
  searchDirectory,
} from '../lib/api/regionalAlerts'
import type { AlertListItem, DirectoryPerson, MyHistoryItem, ReportAccessRow } from '../lib/api/regionalAlerts'
import { describeSupabaseError } from '../lib/api/errors'
import { ALERTS_PATH, ALERT_STATUS_LABEL, formatDateTime } from '../lib/regionalAlerts'

type Mode = 'ver' | 'descargar' | 'ambos'

const MODE_LABEL: Record<Mode, string> = { ver: 'Solo ver', descargar: 'Solo descargar', ambos: 'Ver y descargar' }

function accessText(row: Pick<ReportAccessRow, 'can_view' | 'can_download'>): string {
  if (row.can_view && row.can_download) return 'ver y descargar'
  if (row.can_download) return 'solo descargar'
  return 'solo ver'
}

function GrantModal({ alerts, preset, onClose, onDone }: { alerts: AlertListItem[]; preset?: { alertId: string; profileId: string; name: string }; onClose: () => void; onDone: (message: string) => void }) {
  const [alertId, setAlertId] = useState(preset?.alertId ?? '')
  const [person, setPerson] = useState<{ id: string; name: string } | null>(preset ? { id: preset.profileId, name: preset.name } : null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<DirectoryPerson[]>([])
  const [mode, setMode] = useState<Mode>('ver')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const text = query.trim()
    if (text.length < 3 || person) {
      setResults([])
      return
    }
    let active = true
    const handle = window.setTimeout(() => {
      searchDirectory(text)
        .then((rows) => active && setResults(rows))
        .catch(() => active && setResults([]))
    }, 350)
    return () => {
      active = false
      window.clearTimeout(handle)
    }
  }, [query, person])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!alertId || !person) {
      setError('Elegí la convocatoria y la persona.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await grantReportAccess(alertId, person.id, mode)
      onDone(`${person.name} puede ${accessText({ can_view: mode !== 'descargar', can_download: mode !== 'ver' })} el informe durante 24 horas.`)
    } catch (err) {
      setError(describeSupabaseError(err, 'No pudimos otorgar el acceso.'))
      setBusy(false)
    }
  }

  return (
    <AlertModal title="Dar acceso temporal a un informe" onClose={onClose} locked={busy}>
      <form onSubmit={submit} noValidate>
        <p className="modal-body" style={{ marginTop: 0 }}>
          El acceso dura 24 horas y se vence solo. Queda registrado quién lo otorgó y a quién.
        </p>
        <div className="field">
          <label htmlFor="ra-grant-alert">Convocatoria</label>
          <select id="ra-grant-alert" value={alertId} onChange={(event) => setAlertId(event.target.value)} disabled={busy || !!preset}>
            <option value="">Elegí una convocatoria…</option>
            {alerts.map((item) => (
              <option key={item.id} value={item.id}>
                {item.kind === 'simulacro' ? 'Simulacro' : 'Convocatoria'} {item.code} · {item.description.slice(0, 50)}
              </option>
            ))}
          </select>
        </div>
        {person ? (
          <p>
            <strong>{person.name}</strong>{' '}
            {!preset && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPerson(null)} disabled={busy}>
                Cambiar
              </button>
            )}
          </p>
        ) : (
          <div className="field">
            <label htmlFor="ra-grant-person">Persona (nombre o apellido)</label>
            <input id="ra-grant-person" type="search" value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" disabled={busy} />
            {results.length > 0 && (
              <ul className="ra-pick-results">
                {results.slice(0, 8).map((item) => (
                  <li key={item.profile_id}>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPerson({ id: item.profile_id, name: item.full_name })}>
                      {item.full_name}
                      <span className="ra-muted"> {[item.position, item.station_name].filter(Boolean).join(' · ')}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className="field">
          <label htmlFor="ra-grant-mode">Permiso</label>
          <select id="ra-grant-mode" value={mode} onChange={(event) => setMode(event.target.value as Mode)} disabled={busy}>
            {(Object.keys(MODE_LABEL) as Mode[]).map((key) => (
              <option key={key} value={key}>
                {MODE_LABEL[key]}
              </option>
            ))}
          </select>
        </div>
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="btn btn-outlined" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !alertId || !person}>
            {busy ? 'Otorgando…' : 'Otorgar 24 horas'}
          </button>
        </div>
      </form>
    </AlertModal>
  )
}

function RequestModal({ item, onClose, onDone }: { item: MyHistoryItem; onClose: () => void; onDone: () => void }) {
  return (
    <ReasonModal
      title={`Pedir acceso al informe ${item.code}`}
      description="La Coordinación Regional recibe tu pedido y, si lo aprueba, podés ver o descargar el informe durante 24 horas."
      confirmLabel="Enviar pedido"
      reasonLabel="Para qué lo necesitás (opcional)"
      onClose={onClose}
      onConfirm={async (note) => {
        await requestReportAccess(item.alert_id, note)
        onDone()
      }}
    />
  )
}

function AlertasInformesPageContent() {
  const { access, loaded } = useRegionalAlerts()
  const [finished, setFinished] = useState<AlertListItem[]>([])
  const [requests, setRequests] = useState<ReportAccessRow[]>([])
  const [history, setHistory] = useState<MyHistoryItem[]>([])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [granting, setGranting] = useState<{ alertId: string; profileId: string; name: string } | 'nuevo' | null>(null)
  const [rejecting, setRejecting] = useState<ReportAccessRow | null>(null)
  const [requesting, setRequesting] = useState<MyHistoryItem | null>(null)

  const authority = access.is_authority

  const load = useCallback(async () => {
    try {
      if (authority) {
        const [real, drills, list] = await Promise.all([fetchAlerts('real', true, 100), fetchAlerts('simulacro', true, 100), fetchReportAccessList()])
        setFinished([...real, ...drills].sort((a, b) => (b.finalized_at ?? b.created_at).localeCompare(a.finalized_at ?? a.created_at)))
        setRequests(list)
      } else {
        setHistory(await fetchMyHistory())
      }
      setError(null)
    } catch (err) {
      setError(describeSupabaseError(err, 'No pudimos cargar los informes.'))
    } finally {
      setReady(true)
    }
  }, [authority])

  useEffect(() => {
    if (loaded && access.has_access) void load()
  }, [loaded, access.has_access, load])

  if (loaded && !access.has_access) {
    return <AccessDenied title="Informes de Alertas Regionales" message="Esta sección es para la Coordinación Regional, Informática y Estadística y los cuarteles que participaron de una convocatoria." backTo={ALERTS_PATH} backLabel="Volver a Alertas Regionales" />
  }

  const pending = requests.filter((r) => r.status === 'pendiente')
  const granted = requests.filter((r) => r.status === 'otorgado' && r.active)

  return (
    <div className="ra-page">
      <Link to={ALERTS_PATH} className="back-link">
        ← Alertas Regionales
      </Link>
      <h1 className="page-title">Informes</h1>
      <p className="page-subtitle">
        {authority
          ? 'Los informes de convocatorias finalizadas quedan archivados y no se borran. Podés dar acceso temporal (24 horas) a una persona.'
          : 'Informes de las convocatorias en las que participó tu cuartel. Para ver o descargar uno hace falta que la Coordinación Regional te dé acceso por 24 horas.'}
      </p>
      {notice && <SuccessNotice message={notice} onClose={() => setNotice(null)} />}
      {error && (
        <p className="alert alert-danger" role="alert">
          {error}
        </p>
      )}
      {!ready && !error && <p className="loading-state">Cargando…</p>}

      {authority ? (
        <>
          <section className="card" aria-label="Solicitudes de acceso">
            <div className="ra-list-head">
              <h2 className="ra-section-title">Solicitudes de acceso ({pending.length})</h2>
              <button type="button" className="btn btn-outlined btn-sm" onClick={() => setGranting('nuevo')}>
                <Icon name="plus" size={14} /> Dar acceso a una persona
              </button>
            </div>
            {ready && pending.length === 0 && <p className="ra-muted">No hay solicitudes pendientes.</p>}
            <ul className="ra-config-list">
              {pending.map((row) => (
                <li key={row.id}>
                  <div>
                    <strong>{row.requested_by_name}</strong>
                    <span className="ra-muted">
                      {row.station_name ? `${row.station_name} · ` : ''}
                      {row.alert_kind === 'simulacro' ? 'Simulacro' : 'Convocatoria'} {row.alert_code} · pedido {formatDateTime(row.requested_at)}
                      {row.request_note ? ` · ${row.request_note}` : ''}
                    </span>
                  </div>
                  <div className="ra-actions-row">
                    {(['ver', 'descargar', 'ambos'] as Mode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        className="btn btn-outlined btn-sm"
                        onClick={async () => {
                          try {
                            await grantReportAccess(row.alert_id, row.requested_by, mode)
                            setNotice(`${row.requested_by_name} puede ${accessText({ can_view: mode !== 'descargar', can_download: mode !== 'ver' })} el informe durante 24 horas.`)
                            void load()
                          } catch (err) {
                            setError(describeSupabaseError(err))
                          }
                        }}
                      >
                        {MODE_LABEL[mode]}
                      </button>
                    ))}
                    <button type="button" className="btn btn-danger-outline btn-sm" onClick={() => setRejecting(row)}>
                      Rechazar
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            {granted.length > 0 && (
              <details className="ra-past">
                <summary>Accesos vigentes ({granted.length})</summary>
                <ul className="ra-config-list">
                  {granted.map((row) => (
                    <li key={row.id}>
                      <div>
                        <strong>{row.requested_by_name}</strong>
                        <span className="ra-muted">
                          {row.alert_code} · {accessText(row)} · vence {formatDateTime(row.expires_at)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>

          <section className="card" aria-label="Informes archivados">
            <h2 className="ra-section-title">Informes archivados ({finished.length})</h2>
            {ready && finished.length === 0 && <p className="ra-muted">Todavía no hay convocatorias finalizadas.</p>}
            <ul className="ra-config-list">
              {finished.map((item) => (
                <li key={item.id}>
                  <div>
                    <strong>
                      {item.kind === 'simulacro' ? 'Simulacro' : 'Convocatoria'} {item.code}
                    </strong>
                    <span className="ra-muted">
                      {ALERT_STATUS_LABEL[item.status]} · {formatDateTime(item.finalized_at)} · {item.description.slice(0, 90)}
                    </span>
                  </div>
                  <Link to={`${ALERTS_PATH}/${item.id}/informe`} className="btn btn-primary btn-sm">
                    <Icon name="file" size={14} /> Ver informe
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : (
        <section className="card" aria-label="Convocatorias en las que participó mi cuartel">
          {ready && history.length === 0 && <p className="ra-muted">Tu cuartel todavía no participó de ninguna convocatoria finalizada.</p>}
          <ul className="ra-config-list">
            {history.map((item) => {
              const state = item.access
              return (
                <li key={item.alert_id}>
                  <div>
                    <strong>
                      {item.kind === 'simulacro' ? 'Simulacro' : 'Convocatoria'} {item.code}
                    </strong>
                    <span className="ra-muted">
                      {item.station_name ? `${item.station_name} · ` : ''}
                      {ALERT_STATUS_LABEL[item.status]} · {formatDateTime(item.finalized_at)} · {item.description.slice(0, 90)}
                    </span>
                    {state?.status === 'otorgado' && state.expires_at && (
                      <span className="ra-muted">
                        Acceso: {accessText(state)} hasta {formatDateTime(state.expires_at)}
                      </span>
                    )}
                    {state?.status === 'pendiente' && <span className="ra-muted">Pedido enviado: esperando a la Coordinación.</span>}
                    {state?.status === 'rechazado' && <span className="ra-muted">El pedido fue rechazado.</span>}
                  </div>
                  <div className="ra-actions-row">
                    {item.can_view || item.can_download ? (
                      <Link to={`${ALERTS_PATH}/${item.alert_id}/informe`} className="btn btn-primary btn-sm">
                        <Icon name="file" size={14} /> Abrir informe
                      </Link>
                    ) : (
                      state?.status !== 'pendiente' && (
                        <button type="button" className="btn btn-outlined btn-sm" onClick={() => setRequesting(item)}>
                          Pedir acceso
                        </button>
                      )
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {granting && (
        <GrantModal
          alerts={finished}
          preset={granting === 'nuevo' ? undefined : granting}
          onClose={() => setGranting(null)}
          onDone={(message) => {
            setGranting(null)
            setNotice(message)
            void load()
          }}
        />
      )}
      {rejecting && (
        <ReasonModal
          title={`Rechazar el pedido de ${rejecting.requested_by_name}`}
          confirmLabel="Rechazar pedido"
          reasonLabel="Motivo (opcional)"
          danger
          onClose={() => setRejecting(null)}
          onConfirm={async (reason) => {
            await rejectReportAccess(rejecting.id, reason)
            setRejecting(null)
            setNotice('Pedido rechazado.')
            void load()
          }}
        />
      )}
      {requesting && (
        <RequestModal
          item={requesting}
          onClose={() => setRequesting(null)}
          onDone={() => {
            setRequesting(null)
            setNotice('Pedido enviado. La Coordinación Regional lo va a revisar.')
            void load()
          }}
        />
      )}
    </div>
  )
}

// Todas las pantallas del módulo comparten el encabezado y el menú de la aplicación.
export default function AlertasInformesPage() {
  return (
    <AppShell title="Alertas Regionales">
      <AlertasInformesPageContent />
    </AppShell>
  )
}
