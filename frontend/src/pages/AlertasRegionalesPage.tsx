import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AppShell } from '../components/layout/AppShell'
import { Icon } from '../components/ui/Icon'
import { AccessDenied } from '../components/ui/AccessDenied'
import { SuccessNotice } from '../components/ui/SuccessNotice'
import { useNavigationNotice } from '../hooks/useNavigationNotice'
import { useRegionalAlerts } from '../hooks/useRegionalAlerts'
import { fetchAlerts } from '../lib/api/regionalAlerts'
import type { AlertListItem } from '../lib/api/regionalAlerts'
import { describeSupabaseError } from '../lib/api/errors'
import { ALERTS_PATH, ALERT_STATUS_LABEL, formatDateTime, isOpenStatus, levelLabel, stationStateLabel, statusTone, toneBadgeClass } from '../lib/regionalAlerts'
import { SkeletonList } from '../components/ui/SkeletonList'

type Tab = 'activas' | 'historial' | 'simulacros'

const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'activas', label: 'Activas' },
  { key: 'historial', label: 'Historial' },
  { key: 'simulacros', label: 'Simulacros' },
]

function Counts({ item }: { item: AlertListItem }) {
  const c = item.counts
  if (!c) return null
  return (
    <ul className="ra-chips" aria-label="Resumen de cuarteles">
      <li>{c.total} {c.total === 1 ? 'cuartel' : 'cuarteles'}</li>
      {c.amarilla > 0 && <li>{c.amarilla} en amarilla</li>}
      {c.roja > 0 && <li>{c.roja} en roja</li>}
      {c.pendientes > 0 && <li>{c.pendientes} sin confirmar</li>}
      {c.sin_respuesta > 0 && <li className="is-alert">{c.sin_respuesta} sin respuesta</li>}
      {c.desplazandose > 0 && <li>{c.desplazandose} desplazándose</li>}
      {c.retornaron > 0 && <li>{c.retornaron} retornaron</li>}
      {c.contactos_pendientes > 0 && <li className="is-alert">{c.contactos_pendientes} contacto pendiente</li>}
    </ul>
  )
}

function AlertCard({ item }: { item: AlertListItem }) {
  const drill = item.kind === 'simulacro'
  const closed = item.status === 'finalizada' || item.status === 'archivada'
  return (
    <li className={`card ra-list-card${drill ? ' is-drill' : ''}`}>
      <div className="ra-list-head">
        <h3>
          <Link to={`${ALERTS_PATH}/${item.id}`}>
            {drill ? 'Simulacro' : 'Convocatoria'} {item.code}
          </Link>
        </h3>
        <span className={toneBadgeClass[statusTone(item.status)]}>{ALERT_STATUS_LABEL[item.status]}</span>
      </div>
      {drill && <p className="ra-drill-inline">SIMULACRO — NO MOVILIZAR RECURSOS</p>}
      <p className="ra-list-desc">{item.description}</p>
      <p className="ra-muted">
        {item.requesting_station_name ? `Solicita: ${item.requesting_station_name} · ` : ''}
        Creada {formatDateTime(item.created_at)} por {item.created_by_name}
        {item.finalized_at ? ` · finalizada ${formatDateTime(item.finalized_at)}` : ''}
      </p>
      <Counts item={item} />
      {item.my_stations && item.my_stations.length > 0 && (
        <ul className="ra-chips" aria-label="Tu cuartel">
          {item.my_stations.map((station) => (
            <li key={station.id}>
              {station.station_name}: {levelLabel(station.level)} · {stationStateLabel(station.state, station.level)}
            </li>
          ))}
        </ul>
      )}
      <div className="ra-actions-row">
        <Link to={`${ALERTS_PATH}/${item.id}`} className="btn btn-primary btn-sm">
          {closed ? 'Ver convocatoria' : 'Abrir'}
        </Link>
        {closed && (
          <Link to={`${ALERTS_PATH}/${item.id}/informe`} className="btn btn-outlined btn-sm">
            <Icon name="file" size={14} /> Informe
          </Link>
        )}
      </div>
    </li>
  )
}

function AlertasRegionalesPageContent() {
  const { access, loaded, available, version } = useRegionalAlerts()
  const [params, setParams] = useSearchParams()
  const [notice, setNotice, noticeTone] = useNavigationNotice()
  const tab: Tab = params.get('ver') === 'historial' ? 'historial' : params.get('ver') === 'simulacros' ? 'simulacros' : 'activas'
  const [items, setItems] = useState<AlertListItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const loadingRef = useRef(false)

  const load = useCallback(async () => {
    if (loadingRef.current) return
    loadingRef.current = true
    try {
      let list: AlertListItem[]
      if (tab === 'activas') list = await fetchAlerts('real', false)
      else if (tab === 'historial') list = await fetchAlerts('real', true)
      else {
        const [open, past] = await Promise.all([fetchAlerts('simulacro', false), fetchAlerts('simulacro', true)])
        const seen = new Set(open.map((i) => i.id))
        list = [...open, ...past.filter((i) => !seen.has(i.id))]
      }
      setItems(list)
      setError(null)
    } catch (err) {
      setError(describeSupabaseError(err, 'No pudimos cargar las convocatorias.'))
    } finally {
      loadingRef.current = false
    }
  }, [tab])

  useEffect(() => {
    setItems(null)
    void load()
  }, [load, version])

  useEffect(() => {
    const handle = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, 10_000)
    return () => window.clearInterval(handle)
  }, [load])

  if (loaded && (!available || !access.has_access)) {
    return (
      <AccessDenied
        title="Alertas Regionales"
        message={
          available
            ? 'Esta sección es para la Coordinación Regional, sus delegados, Informática y Estadística, y las personas de los cuarteles que tienen una convocatoria activa.'
            : 'Alertas Regionales todavía no está disponible: falta aplicar las actualizaciones de la base de datos. Avisá a Informática y Estadística.'
        }
      />
    )
  }

  const canStartDrill = access.is_informatica || access.is_coordinator
  const list = items ?? []
  const activeCount = tab === 'activas' ? list.filter((i) => isOpenStatus(i.status)).length : 0

  return (
    <div className="ra-page">
      <header className="ra-detail-head">
        <div>
          <h1 className="page-title">Alertas Regionales</h1>
          <p className="page-subtitle">Convocatorias de alerta y movilización de los cuarteles de la Regional.</p>
        </div>
      </header>
      {notice && <SuccessNotice message={notice} tone={noticeTone} onClose={() => setNotice(null)} />}

      {access.can_control && (
        <div className="ra-actions-bar" role="toolbar" aria-label="Acciones">
          <Link to={`${ALERTS_PATH}/nueva`} className="btn btn-primary">
            <Icon name="plus" size={16} /> Nueva convocatoria
          </Link>
          {canStartDrill && (
            <Link to={`${ALERTS_PATH}/simulacro-rapido`} className="btn btn-outlined">
              Iniciar simulacro rápido
            </Link>
          )}
          {canStartDrill && (
            <Link to={`${ALERTS_PATH}/nueva?tipo=simulacro`} className="btn btn-ghost">
              Simulacro personalizado
            </Link>
          )}
          {access.is_authority && (
            <Link to={`${ALERTS_PATH}/configuracion`} className="btn btn-outlined">
              <Icon name="settings" size={16} /> Receptores y delegados
            </Link>
          )}
          <Link to={`${ALERTS_PATH}/informes`} className="btn btn-outlined">
            <Icon name="file" size={16} /> Informes
          </Link>
        </div>
      )}
      {!access.can_control && (
        <div className="ra-actions-bar" role="toolbar" aria-label="Acciones">
          <Link to={`${ALERTS_PATH}/informes`} className="btn btn-outlined">
            <Icon name="file" size={16} /> Informes de convocatorias en las que participó mi cuartel
          </Link>
        </div>
      )}

      <div className="tabs" role="tablist" aria-label="Convocatorias">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            className={`tab${tab === item.key ? ' active' : ''}`}
            onClick={() => setParams(item.key === 'activas' ? {} : { ver: item.key }, { replace: true })}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error && (
        <p className="alert alert-danger" role="alert">
          {error}
        </p>
      )}
      {items === null && !error && <SkeletonList label="Cargando convocatorias…" />}
      {items !== null && list.length === 0 && (
        <p className="empty-state">
          {tab === 'activas' ? 'No hay convocatorias activas.' : tab === 'historial' ? 'Todavía no hay convocatorias finalizadas.' : 'No hay simulacros registrados.'}
        </p>
      )}
      {tab === 'activas' && activeCount > 0 && (
        <p className="ra-muted" aria-live="polite">
          {activeCount} {activeCount === 1 ? 'convocatoria activa' : 'convocatorias activas'}
        </p>
      )}
      <ul className="ra-list">
        {list.map((item) => (
          <AlertCard key={item.id} item={item} />
        ))}
      </ul>
    </div>
  )
}

// Todas las pantallas del módulo comparten el encabezado y el menú de la aplicación.
export default function AlertasRegionalesPage() {
  return (
    <AppShell title="Alertas Regionales">
      <AlertasRegionalesPageContent />
    </AppShell>
  )
}
