import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AppShell } from '../components/layout/AppShell'
import { Icon } from '../components/ui/Icon'
import { SuccessNotice } from '../components/ui/SuccessNotice'
import { AlertFacts } from '../components/regionalAlerts/AlertFacts'
import { AlertTimeline } from '../components/regionalAlerts/AlertTimeline'
import { AddStationsModal } from '../components/regionalAlerts/AddStationsModal'
import { ControlStationCard } from '../components/regionalAlerts/ControlStationCard'
import { EditAlertModal } from '../components/regionalAlerts/EditAlertModal'
import { EscalateModal } from '../components/regionalAlerts/EscalateModal'
import { ReasonModal } from '../components/regionalAlerts/ReasonModal'
import { StationResponse } from '../components/regionalAlerts/StationResponse'
import { useAlertLive, useNow } from '../hooks/useAlertLive'
import { useConfirm } from '../hooks/useConfirm'
import { useRegionalAlerts } from '../hooks/useRegionalAlerts'
import { fetchAlert, fetchAlertEvents, finalizeAlert, issueAlert, liftAlert } from '../lib/api/regionalAlerts'
import type { AlertDetail, AlertEvent, AlertStation } from '../lib/api/regionalAlerts'
import { describeSupabaseError, postgrestCode } from '../lib/api/errors'
import { ALERTS_PATH, ALERT_STATUS_LABEL, DRILL_BANNER, formatDateTime, isOpenStatus, statusTone, toneBadgeClass } from '../lib/regionalAlerts'

type Modal = 'editar' | 'agregar' | 'escalar' | 'finalizar' | null

function stationOrder(a: AlertStation, b: AlertStation): number {
  const rank = (s: AlertStation) => (s.state === 'sin_respuesta' ? 0 : s.state === 'pendiente' ? 1 : s.state === 'desplazandose' ? 2 : s.lifted_at ? 5 : s.state === 'retorno' ? 4 : 3)
  return rank(a) - rank(b) || (a.level === b.level ? 0 : a.level === 'roja' ? -1 : 1) || a.station_name.localeCompare(b.station_name, 'es')
}

// Convocatoria: consola de la Coordinación (quien puede operarla) o respuesta del cuartel (quien recibe el aviso). La base decide cuál
// de las dos corresponde y qué datos devuelve; esta pantalla solo presenta lo que recibe y se mantiene al día sola.
function AlertaDetallePageContent() {
  const { id } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const confirm = useConfirm()
  const { refresh: refreshActive } = useRegionalAlerts()
  const [detail, setDetail] = useState<AlertDetail | null>(null)
  const [events, setEvents] = useState<AlertEvent[]>([])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [modal, setModal] = useState<Modal>(null)
  const [escalateFor, setEscalateFor] = useState<string[] | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [showTimeline, setShowTimeline] = useState(false)
  const [lostAccess, setLostAccess] = useState(false)
  const loadingRef = useRef(false)

  const load = useCallback(async () => {
    if (!id || loadingRef.current) return
    loadingRef.current = true
    try {
      const next = await fetchAlert(id)
      setDetail(next)
      setError(null)
      setLostAccess(false)
      if (next.can_control) {
        const list = await fetchAlertEvents(id).catch(() => null)
        if (list) setEvents(list)
      }
    } catch (err) {
      const code = postgrestCode(err)
      if (code === '42501') setLostAccess(true)
      else setError(describeSupabaseError(err, 'No pudimos cargar la convocatoria.'))
    } finally {
      loadingRef.current = false
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    setLoading(true)
    setDetail(null)
    void load()
  }, [load])

  useAlertLive(id ?? null, load)
  const now = useNow(detail !== null && isOpenStatus(detail.alert.status))

  const reloadAll = useCallback(
    (message?: string) => {
      if (typeof message === 'string') setNotice(message)
      void load()
      void refreshActive()
    },
    [load, refreshActive],
  )

  const stations = useMemo(() => [...(detail?.stations ?? [])].sort(stationOrder), [detail])

  if (!id) return null
  if (loading) return <p className="loading-state">Cargando convocatoria…</p>
  if (lostAccess) {
    return (
      <div className="card">
        <h1 className="page-title">No tenés acceso a esta convocatoria</h1>
        <p>Solo la ven las personas de los cuarteles convocados, la Coordinación Regional, sus delegados e Informática y Estadística.</p>
        <Link to={ALERTS_PATH} className="btn btn-outlined">
          Volver a Alertas Regionales
        </Link>
      </div>
    )
  }
  if (!detail) {
    return (
      <div>
        <Link to={ALERTS_PATH} className="back-link">
          ← Alertas Regionales
        </Link>
        <p className="alert alert-danger" role="alert">
          {error ?? 'No encontramos la convocatoria.'}
        </p>
      </div>
    )
  }

  const { alert } = detail
  const control = detail.can_control
  const drill = alert.kind === 'simulacro'
  const draft = alert.status === 'borrador'
  const open = isOpenStatus(alert.status)
  const closed = alert.status === 'finalizada' || alert.status === 'archivada'
  const live = stations.filter((s) => s.lifted_at === null && s.state !== 'levantada' && s.state !== 'retorno')
  const yellow = live.filter((s) => s.level === 'amarilla')
  const red = live.filter((s) => s.level === 'roja' || s.state === 'desplazandose')
  const pending = stations.filter((s) => s.state === 'pendiente')
  const noResponse = stations.filter((s) => s.state === 'sin_respuesta')
  const moving = stations.filter((s) => s.state === 'desplazandose')
  const returned = stations.filter((s) => s.state === 'retorno')
  const contactPending = stations.filter((s) => s.pending_contact_since !== null)
  const focusStation = searchParams.get('cuartel')
  const mine = control ? [] : [...stations].sort((a, b) => (a.id === focusStation ? -1 : b.id === focusStation ? 1 : stationOrder(a, b)))

  async function act(action: () => Promise<string | void>) {
    setBusy(true)
    setError(null)
    try {
      const message = await action()
      reloadAll(typeof message === 'string' ? message : undefined)
    } catch (err) {
      setError(describeSupabaseError(err))
    } finally {
      setBusy(false)
    }
  }

  async function issue() {
    const ok = await confirm({
      title: drill ? '¿Emitir el simulacro?' : '¿Emitir la convocatoria?',
      message: drill ? 'Los cuarteles elegidos reciben el aviso con la leyenda "SIMULACRO — NO MOVILIZAR RECURSOS".' : 'Los cuarteles elegidos reciben el aviso de inmediato.',
      confirmLabel: drill ? 'Emitir simulacro' : 'Emitir convocatoria',
    })
    if (!ok) return
    await act(async () => {
      await issueAlert(alert.id)
      return 'Convocatoria emitida. Los avisos ya salieron.'
    })
  }

  async function lift(scope: 'rojas' | 'amarillas') {
    const ok = await confirm({
      title: scope === 'rojas' ? '¿Levantar las alertas rojas?' : '¿Levantar las alertas amarillas?',
      message:
        scope === 'rojas'
          ? 'Los cuarteles en roja reciben el aviso de levantamiento. Si una unidad se está desplazando, tendrá que confirmar su retorno.'
          : 'Los cuarteles en amarilla reciben el aviso de levantamiento y las repeticiones se detienen.',
      confirmLabel: scope === 'rojas' ? 'Levantar rojas' : 'Levantar amarillas',
      tone: 'danger',
    })
    if (!ok) return
    await act(async () => {
      const result = await liftAlert(alert.id, scope)
      return result.lifted > 0 ? `Se levantaron ${result.lifted} ${result.lifted === 1 ? 'alerta' : 'alertas'}.` : 'No había alertas para levantar.'
    })
  }

  return (
    <div className="ra-detail">
      <Link to={ALERTS_PATH} className="back-link">
        ← Alertas Regionales
      </Link>
      {drill && (
        <div className="ra-drill-banner ra-drill-sticky" role="note">
          {DRILL_BANNER}
        </div>
      )}
      <header className="ra-detail-head">
        <div>
          <h1 className="page-title">
            {drill ? 'Simulacro' : 'Convocatoria'} {alert.code}
          </h1>
          <p className="page-subtitle">
            Creada por {alert.created_by_name} el {formatDateTime(alert.created_at)}
            {alert.issued_at ? ` · emitida ${formatDateTime(alert.issued_at)}` : ''}
          </p>
        </div>
        <span className={toneBadgeClass[statusTone(alert.status)]}>{ALERT_STATUS_LABEL[alert.status]}</span>
      </header>

      {notice && <SuccessNotice message={notice} onClose={() => setNotice(null)} />}
      {error && (
        <p className="alert alert-danger" role="alert">
          {error}
        </p>
      )}

      {control && (
        <>
          {contactPending.length > 0 && (
            <p className="alert alert-danger" role="alert">
              <Icon name="alertTriangle" size={18} /> Falta registrar el contacto con {contactPending.length === 1 ? 'un cuartel' : `${contactPending.length} cuarteles`} sin respuesta:{' '}
              {contactPending.map((s) => s.station_name).join(', ')}.
            </p>
          )}
          <section className="card ra-summary" aria-label="Resumen de la convocatoria">
            <dl className="ra-counters">
              <div>
                <dt>Amarillas</dt>
                <dd>{yellow.length}</dd>
              </div>
              <div>
                <dt>Rojas</dt>
                <dd>{red.length}</dd>
              </div>
              <div>
                <dt>Sin confirmar</dt>
                <dd>{pending.length}</dd>
              </div>
              <div className={noResponse.length > 0 ? 'is-alert' : undefined}>
                <dt>Sin respuesta</dt>
                <dd>{noResponse.length}</dd>
              </div>
              <div>
                <dt>Desplazándose</dt>
                <dd>{moving.length}</dd>
              </div>
              <div>
                <dt>Retornaron</dt>
                <dd>{returned.length}</dd>
              </div>
            </dl>
            {detail.totals && (
              <p className="ra-totals">
                <strong>Recursos declarados:</strong> {detail.totals.units} {detail.totals.units === 1 ? 'unidad' : 'unidades'} · {detail.totals.personnel} efectivos · {Math.round(detail.totals.water_liters).toLocaleString('es-AR')} L de agua
                {' · '}
                {detail.totals.stations_with_sheet} {detail.totals.stations_with_sheet === 1 ? 'cuartel con ficha' : 'cuarteles con ficha'}
              </p>
            )}
          </section>

          <div className="ra-actions-bar" role="toolbar" aria-label="Acciones de la convocatoria">
            {draft && (
              <button type="button" className="btn btn-primary" onClick={issue} disabled={busy || stations.length === 0}>
                {drill ? 'Emitir simulacro' : 'Emitir convocatoria'}
              </button>
            )}
            {!closed && (
              <button type="button" className="btn btn-outlined" onClick={() => setModal('agregar')} disabled={busy}>
                <Icon name="plus" size={16} /> Agregar cuarteles
              </button>
            )}
            {open && yellow.length > 0 && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  setEscalateFor(undefined)
                  setModal('escalar')
                }}
                disabled={busy}
              >
                Pasar a roja
              </button>
            )}
            {open && red.length > 0 && (
              <button type="button" className="btn btn-outlined" onClick={() => lift('rojas')} disabled={busy}>
                Levantar rojas
              </button>
            )}
            {open && yellow.length > 0 && (
              <button type="button" className="btn btn-outlined" onClick={() => lift('amarillas')} disabled={busy}>
                Levantar amarillas
              </button>
            )}
            {!closed && !draft && (
              <button type="button" className="btn btn-danger-outline" onClick={() => setModal('finalizar')} disabled={busy}>
                Finalizar convocatoria
              </button>
            )}
            {!closed && (
              <button type="button" className="btn btn-ghost" onClick={() => setModal('editar')} disabled={busy}>
                <Icon name="edit" size={16} /> Editar datos
              </button>
            )}
            {closed && (
              <Link to={`${ALERTS_PATH}/${alert.id}/informe`} className="btn btn-primary">
                <Icon name="file" size={16} /> Ver informe
              </Link>
            )}
          </div>
        </>
      )}

      <section className="card" aria-label="Datos de la convocatoria">
        <AlertFacts
          description={alert.description}
          collaboration={alert.collaboration_needed}
          requestingStation={alert.requesting_station_name}
          referencePoint={alert.reference_point}
          locationUrl={alert.location_url}
          latitude={alert.latitude}
          longitude={alert.longitude}
          instructions={alert.general_instructions}
        />
        {alert.finalized_at && (
          <p className="ra-muted">
            Finalizada el {formatDateTime(alert.finalized_at)}
            {alert.finalize_reason ? ` · ${alert.finalize_reason}` : ''}
          </p>
        )}
      </section>

      {control ? (
        <section aria-label="Cuarteles convocados">
          <h2 className="ra-section-title">Cuarteles convocados ({stations.length})</h2>
          {stations.length === 0 && <p className="empty-state">Todavía no hay cuarteles en esta convocatoria. Agregalos con el botón "Agregar cuarteles".</p>}
          <div className="ra-station-grid">
            {stations.map((station) => (
              <ControlStationCard
                key={station.id}
                alert={alert}
                station={station}
                now={now}
                onChanged={reloadAll}
                onEscalate={(stationId) => {
                  setEscalateFor([stationId])
                  setModal('escalar')
                }}
              />
            ))}
          </div>
        </section>
      ) : (
        <section aria-label="Respuesta de tu cuartel">
          {mine.length === 0 && <p className="empty-state">Tu cuartel no tiene una alerta en esta convocatoria.</p>}
          {mine.map((station) => (
            <StationResponse key={station.id} alert={alert} station={station} onChanged={reloadAll} />
          ))}
        </section>
      )}

      {control && (
        <section className="card" aria-label="Historia de la convocatoria">
          <button type="button" className="btn btn-ghost" onClick={() => setShowTimeline((v) => !v)} aria-expanded={showTimeline}>
            {showTimeline ? 'Ocultar la historia' : `Ver la historia completa (${events.length} movimientos)`}
          </button>
          {showTimeline && <AlertTimeline events={events} />}
        </section>
      )}

      {modal === 'editar' && (
        <EditAlertModal
          alert={alert}
          onClose={() => setModal(null)}
          onDone={(changed) => {
            setModal(null)
            reloadAll(changed ? 'Datos modificados. Los cuarteles recibieron la actualización.' : 'No había cambios para guardar.')
          }}
        />
      )}
      {modal === 'agregar' && (
        <AddStationsModal
          alert={alert}
          current={stations}
          onClose={() => setModal(null)}
          onDone={(added) => {
            setModal(null)
            reloadAll(added > 0 ? `Se ${added === 1 ? 'agregó 1 cuartel' : `agregaron ${added} cuarteles`}.` : 'No se agregó ningún cuartel.')
          }}
        />
      )}
      {modal === 'escalar' && (
        <EscalateModal
          alert={alert}
          yellowStations={yellow}
          preselected={escalateFor}
          onClose={() => setModal(null)}
          onDone={(count) => {
            setModal(null)
            reloadAll(`${count} ${count === 1 ? 'cuartel pasó' : 'cuarteles pasaron'} a alerta roja.`)
          }}
        />
      )}
      {modal === 'finalizar' && (
        <ReasonModal
          title="Finalizar la convocatoria"
          description="Se levantan todas las alertas, todos los cuarteles reciben el aviso y la convocatoria queda cerrada y archivada con su informe. No se borra nada. Si hay unidades desplazándose, tendrán que confirmar su retorno."
          confirmLabel="Finalizar convocatoria"
          reasonLabel="Motivo de cierre (opcional)"
          danger
          onClose={() => setModal(null)}
          onConfirm={async (reason) => {
            const result = await finalizeAlert(alert.id, reason)
            setModal(null)
            reloadAll(
              result.pending_returns > 0
                ? `Convocatoria finalizada. Faltan ${result.pending_returns} ${result.pending_returns === 1 ? 'retorno' : 'retornos'} por confirmar; el informe queda completo cuando regresen.`
                : 'Convocatoria finalizada y archivada.',
            )
            if (result.pending_returns === 0) navigate(`${ALERTS_PATH}/${alert.id}/informe`)
          }}
        />
      )}
    </div>
  )
}

// Todas las pantallas del módulo comparten el encabezado y el menú de la aplicación.
export default function AlertaDetallePage() {
  return (
    <AppShell title="Alertas Regionales">
      <AlertaDetallePageContent />
    </AppShell>
  )
}
