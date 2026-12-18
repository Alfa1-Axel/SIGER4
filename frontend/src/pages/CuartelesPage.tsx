import { Fragment, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AppShell } from '../components/layout/AppShell'
import { Icon } from '../components/ui/Icon'
import { fetchStationBasicDirectory, fetchStations } from '../lib/api/stations'
import { fetchSubsedes } from '../lib/api/subsedes'
import { fetchStationCompliance, COMPLIANCE_STATUS_BADGE, COMPLIANCE_STATUS_LABEL } from '../lib/api/compliance'
import type { Station, StationBasic, StationCompliance, StationStatus, Subsede } from '../types/database'
import { useAuth } from '../hooks/useAuth'
import { describeSupabaseError } from '../lib/api/errors'
import { SkeletonList } from '../components/ui/SkeletonList'
import { DetailPanel } from '../components/ui/DetailPanel'
import { useListDetail } from '../hooks/useListDetail'

const STATUS_LABEL: Record<StationStatus, string> = {
  operativo: 'Operativo',
  no_operativo: 'No operativo',
}

const STATUS_BADGE: Record<StationStatus, string> = {
  operativo: 'badge-success',
  no_operativo: 'badge-danger',
}

// Vista rápida: solo lo que la lista ya cargó (la ficha completa tiene el resto y las acciones).
function StationQuickView({ station, internal, compliance }: { station: StationBasic; internal: Station | undefined; compliance: StationCompliance | undefined }) {
  const facts: Array<[string, ReactNode]> = []
  if (station.address) facts.push(['Dirección', station.address])
  if (station.zone) facts.push(['Zona', station.zone])
  if (station.phone) facts.push(['Teléfono', <a key="tel" href={`tel:${station.phone}`}>{station.phone}</a>])
  if (station.email) facts.push(['Correo', <a key="mail" href={`mailto:${station.email}`}>{station.email}</a>])
  if (station.founded_year) facts.push(['Fundado', String(station.founded_year)])
  return (
    <>
      <div className="u-flex u-gap-6 u-wrap">
        <span className={`badge ${STATUS_BADGE[station.status]}`}>{STATUS_LABEL[station.status]}</span>
        {internal && compliance && (
          <span className={`badge ${COMPLIANCE_STATUS_BADGE[compliance.compliance_status]}`}>{COMPLIANCE_STATUS_LABEL[compliance.compliance_status]}</span>
        )}
      </div>
      {facts.length > 0 ? (
        <dl className="detail-facts">
          {facts.map(([label, value]) => (
            <Fragment key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </Fragment>
          ))}
        </dl>
      ) : (
        <p className="u-m-0 u-text-sm u-text-secondary">Este cuartel todavía no tiene datos de contacto cargados.</p>
      )}
      {internal && (
        <div className="detail-stats">
          <div>
            <div className="u-fw-700">{String(internal.personnel_count).padStart(2, '0')}</div>
            <div className="u-text-xs u-text-muted">EFECTIVOS</div>
          </div>
          <div>
            <div className="u-fw-700">{String(internal.vehicles_count).padStart(2, '0')}</div>
            <div className="u-text-xs u-text-muted">MÓVILES</div>
          </div>
          <div>
            <div className="u-fw-700">{internal.response_time_minutes != null ? `${internal.response_time_minutes}min` : '—'}</div>
            <div className="u-text-xs u-text-muted">RESPUESTA</div>
          </div>
        </div>
      )}
    </>
  )
}

export function CuartelesPage() {
  const { isAdmin } = useAuth()
  // Ficha institucional de TODOS los cuarteles (la ve cualquier usuario activo, 0119) y, aparte, los
  // cuarteles que esta persona puede leer completos (RLS): de esos se suman efectivos, móviles y estado de carga.
  const [directory, setDirectory] = useState<StationBasic[]>([])
  const [accessible, setAccessible] = useState<Map<string, Station>>(new Map())
  const [subsedes, setSubsedes] = useState<Subsede[]>([])
  const [compliance, setCompliance] = useState<StationCompliance[]>([])
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<StationStatus | 'todos'>('todos')
  const [subsedeFilter, setSubsedeFilter] = useState<string | 'todas'>('todas')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    Promise.all([
      fetchStationBasicDirectory(),
      fetchStations().catch(() => [] as Station[]),
      fetchSubsedes(),
      fetchStationCompliance().catch(() => [] as StationCompliance[]),
    ])
      .then(([directoryData, stationsData, subsedesData, complianceData]) => {
        if (!active) return
        setDirectory(directoryData)
        setAccessible(new Map(stationsData.map((s) => [s.id, s])))
        setSubsedes(subsedesData)
        setCompliance(complianceData)
      })
      .catch((err) => active && setError(describeSupabaseError(err, 'No pudimos cargar los cuarteles. Reintentá en unos segundos.')))
      .finally(() => active && setLoading(false))
    return () => {
      active = false
    }
  }, [])

  const detail = useListDetail('cuarteles', useMemo(() => directory.map((s) => s.id), [directory]), !loading)
  const selectedStation = detail.selectedId ? directory.find((s) => s.id === detail.selectedId) : undefined

  const complianceByStationId = useMemo(() => new Map(compliance.map((c) => [c.station_id, c])), [compliance])

  const filtered = useMemo(() => {
    const q = query.toLowerCase()
    return directory.filter((s) => {
      const matchesQuery = !q || s.name.toLowerCase().includes(q) || (s.zone ?? '').toLowerCase().includes(q) || (s.address ?? '').toLowerCase().includes(q)
      const matchesStatus = statusFilter === 'todos' || s.status === statusFilter
      const matchesSubsede = subsedeFilter === 'todas' || s.subsede_id === subsedeFilter
      return matchesQuery && matchesStatus && matchesSubsede
    })
  }, [directory, query, statusFilter, subsedeFilter])

  const anyInternal = accessible.size > 0

  return (
    <AppShell title="Cuarteles">
      <h1 className="page-title">Cuarteles</h1>
      <p className="page-subtitle">
        {anyInternal
          ? 'Los cuarteles de la Regional 4. De los tuyos ves además los efectivos, los móviles y el estado de carga.'
          : 'Los cuarteles de la Regional 4, con su ficha institucional: ubicación, contacto y autoridades.'}
      </p>

      <div className="search-input u-mb-12">
        <Icon name="search" size={16} />
        <input
          placeholder="Nombre, zona o dirección…"
          aria-label="Buscar cuartel por nombre, zona o dirección"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="u-flex u-gap-8 u-mb-20 u-wrap">
        {(['todos', 'operativo', 'no_operativo'] as const).map((status) => (
          <button
            key={status}
            type="button"
            onClick={() => setStatusFilter(status)}
            className="chip"
            aria-pressed={statusFilter === status}
          >
            {status === 'todos' ? 'Todos' : STATUS_LABEL[status]}
          </button>
        ))}
      </div>

      <div className="u-flex u-gap-8 u-mb-20 u-wrap">
        <button
          type="button"
          onClick={() => setSubsedeFilter('todas')}
          className="chip"
          aria-pressed={subsedeFilter === 'todas'}
        >
          Todas las subsedes
        </button>
        {subsedes.map((subsede) => (
          <button
            key={subsede.id}
            type="button"
            onClick={() => setSubsedeFilter(subsede.id)}
            className="chip"
            aria-pressed={subsedeFilter === subsede.id}
          >
            {subsede.name}
          </button>
        ))}
      </div>

      {error && (
        <div className="alert alert-danger" role="alert">{error}</div>
      )}

      {loading && <SkeletonList label="Cargando cuarteles…" />}
      {!loading && !error && filtered.length === 0 && (
        <div className="empty-state">No encontramos cuarteles con esa búsqueda o filtro.</div>
      )}

      <div className={`split-layout${selectedStation ? ' has-panel' : ''}`}>
      <div className="u-flex u-flex-col u-gap-16 u-min-w-0">
        {filtered.map((station) => {
          const internal = accessible.get(station.id)
          const stationCompliance = complianceByStationId.get(station.id)
          return (
          <Link
            key={station.id}
            to={`/cuarteles/${station.id}`}
            className="card-solid"
            style={{ textDecoration: 'none', color: 'inherit', display: 'block' }}
            {...detail.rowProps(station.id)}
          >
            <div className="u-flex u-justify-between u-items-start u-gap-8">
              <div className="u-min-w-0">
                <div className="u-flex u-gap-6 u-wrap u-mb-8">
                  <span className={`badge ${STATUS_BADGE[station.status]}`}>{STATUS_LABEL[station.status]}</span>
                  {internal && stationCompliance && (
                    <span className={`badge ${COMPLIANCE_STATUS_BADGE[stationCompliance.compliance_status]}`}>
                      {COMPLIANCE_STATUS_LABEL[stationCompliance.compliance_status]}
                    </span>
                  )}
                </div>
                <h3 style={{ margin: '0 0 2px', fontSize: 16, overflowWrap: 'anywhere' }}>{station.name}</h3>
                <p className="u-m-0 u-text-xs u-text-secondary u-wrap-anywhere">
                  {station.address ?? station.zone ?? 'Sin dirección registrada'}
                </p>
                <p className="u-text-xs u-text-muted" style={{ margin: '2px 0 0' }}>
                  {station.subsede_name ?? 'Sin subsede'}
                </p>
              </div>
              <Icon name="chevronRight" size={18} />
            </div>
            {internal && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: 8,
                  marginTop: 16,
                  paddingTop: 12,
                  borderTop: '1px solid var(--color-border)',
                  textAlign: 'center',
                }}
              >
                <div title="Total de efectivos">
                  <div className="u-fw-700">{String(internal.personnel_count).padStart(2, '0')}</div>
                  <div className="u-text-xs u-text-muted">EFECTIVOS</div>
                </div>
                <div>
                  <div className="u-fw-700">{String(internal.vehicles_count).padStart(2, '0')}</div>
                  <div className="u-text-xs u-text-muted">MÓVILES</div>
                </div>
                <div>
                  <div className="u-fw-700" style={{ color: 'var(--color-link)' }}>
                    {internal.response_time_minutes != null ? `${internal.response_time_minutes}min` : '—'}
                  </div>
                  <div className="u-text-xs u-text-muted">RESPUESTA</div>
                </div>
              </div>
            )}
          </Link>
          )
        })}
      </div>
      {selectedStation && (
        <DetailPanel
          title={selectedStation.name}
          subtitle={selectedStation.subsede_name ?? 'Sin subsede'}
          fullHref={`/cuarteles/${selectedStation.id}`}
          fullLabel="Abrir la ficha del cuartel"
          onClose={detail.close}
        >
          <StationQuickView station={selectedStation} internal={accessible.get(selectedStation.id)} compliance={complianceByStationId.get(selectedStation.id)} />
        </DetailPanel>
      )}
      </div>

      {isAdmin && (
        <Link
          to="/cuarteles/nuevo"
          className="btn btn-primary btn-icon fab"
          aria-label="Nuevo cuartel"
        >
          <Icon name="plus" size={20} />
          <span className="fab-label">Nuevo cuartel</span>
        </Link>
      )}
    </AppShell>
  )
}
