import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { AppShell } from '../components/layout/AppShell'
import { Icon } from '../components/ui/Icon'
import { AccessDenied } from '../components/ui/AccessDenied'
import { SuccessNotice } from '../components/ui/SuccessNotice'
import { AlertModal } from '../components/regionalAlerts/AlertModal'
import { ReceiverPickerModal } from '../components/regionalAlerts/ReceiverPickerModal'
import { useConfirm } from '../hooks/useConfirm'
import { useRegionalAlerts } from '../hooks/useRegionalAlerts'
import { fetchDelegates, fetchStationsOverview, grantDelegate, revokeDelegate, searchDirectory, setStationReceivers } from '../lib/api/regionalAlerts'
import type { DelegateRow, DirectoryPerson, StationOverview } from '../lib/api/regionalAlerts'
import { describeSupabaseError } from '../lib/api/errors'
import { ALERTS_PATH, formatDateTime } from '../lib/regionalAlerts'

function GrantDelegateModal({ onClose, onDone }: { onClose: () => void; onDone: (name: string) => void }) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<DirectoryPerson[]>([])
  const [person, setPerson] = useState<DirectoryPerson | null>(null)
  const [note, setNote] = useState('')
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
    if (!person) {
      setError('Elegí a la persona.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await grantDelegate(person.profile_id, note)
      onDone(person.full_name)
    } catch (err) {
      setError(describeSupabaseError(err, 'No pudimos autorizar al delegado.'))
      setBusy(false)
    }
  }

  return (
    <AlertModal title="Autorizar un delegado" onClose={onClose} locked={busy}>
      <form onSubmit={submit} noValidate>
        <p className="modal-body" style={{ marginTop: 0 }}>
          Un delegado puede crear, administrar y levantar convocatorias mientras esté autorizado. No puede autorizar a otros ni cambiar la configuración. La autorización dura hasta que se revoque.
        </p>
        {person ? (
          <p>
            <strong>{person.full_name}</strong> <span className="ra-muted">{[person.position, person.station_name].filter(Boolean).join(' · ')}</span>{' '}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPerson(null)} disabled={busy}>
              Cambiar
            </button>
          </p>
        ) : (
          <div className="field">
            <label htmlFor="ra-del-search">Buscar a la persona (nombre o apellido)</label>
            <input id="ra-del-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" disabled={busy} />
            {results.length > 0 && (
              <ul className="ra-pick-results">
                {results.slice(0, 8).map((item) => (
                  <li key={item.profile_id}>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPerson(item)}>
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
          <label htmlFor="ra-del-note">Nota (opcional)</label>
          <input id="ra-del-note" type="text" maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} disabled={busy} />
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
          <button type="submit" className="btn btn-primary" disabled={busy || !person}>
            {busy ? 'Autorizando…' : 'Autorizar delegado'}
          </button>
        </div>
      </form>
    </AlertModal>
  )
}

function AlertasConfiguracionPageContent() {
  const { access, loaded } = useRegionalAlerts()
  const confirm = useConfirm()
  const [stations, setStations] = useState<StationOverview[] | null>(null)
  const [delegates, setDelegates] = useState<DelegateRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [editing, setEditing] = useState<StationOverview | null>(null)
  const [granting, setGranting] = useState(false)
  const [filter, setFilter] = useState('')

  const load = useCallback(async () => {
    try {
      const [rows, people] = await Promise.all([fetchStationsOverview(), fetchDelegates()])
      setStations(rows)
      setDelegates(people)
      setError(null)
    } catch (err) {
      setError(describeSupabaseError(err, 'No pudimos cargar la configuración.'))
    }
  }, [])

  useEffect(() => {
    if (access.is_authority) void load()
  }, [access.is_authority, load])

  if (loaded && !access.is_authority) {
    return (
      <AccessDenied
        title="Receptores y delegados"
        message="La configuración de receptores y delegados es de la Coordinación Regional y de Informática y Estadística."
        backTo={ALERTS_PATH}
        backLabel="Volver a Alertas Regionales"
      />
    )
  }

  async function revoke(row: DelegateRow) {
    const ok = await confirm({ title: `¿Revocar a ${row.name}?`, message: 'Deja de poder operar convocatorias. Lo que hizo queda en la historia.', confirmLabel: 'Revocar autorización', tone: 'danger' })
    if (!ok) return
    try {
      await revokeDelegate(row.profile_id)
      setNotice(`Se revocó la autorización de ${row.name}.`)
      void load()
    } catch (err) {
      setError(describeSupabaseError(err))
    }
  }

  const text = filter.trim().toLowerCase()
  const visible = (stations ?? []).filter((station) => !text || station.name.toLowerCase().includes(text))
  const activeDelegates = (delegates ?? []).filter((d) => d.active)
  const pastDelegates = (delegates ?? []).filter((d) => !d.active)

  return (
    <div className="ra-page">
      <Link to={ALERTS_PATH} className="back-link">
        ← Alertas Regionales
      </Link>
      <h1 className="page-title">Receptores y delegados</h1>
      <p className="page-subtitle">Quién recibe el aviso en cada cuartel y quién puede operar convocatorias además de la Coordinación.</p>
      {notice && <SuccessNotice message={notice} onClose={() => setNotice(null)} />}
      {error && (
        <p className="alert alert-danger" role="alert">
          {error}
        </p>
      )}

      <section className="card" aria-label="Receptores por cuartel">
        <h2 className="ra-section-title">Receptores por cuartel</h2>
        <p className="ra-muted">Los receptores son quienes reciben el aviso de su cuartel. El primero que confirma queda como responsable y corta las repeticiones. Un cuartel sin receptores no se puede convocar.</p>
        <div className="field">
          <label htmlFor="ra-cfg-filter">Buscar cuartel</label>
          <input id="ra-cfg-filter" type="search" value={filter} onChange={(event) => setFilter(event.target.value)} autoComplete="off" />
        </div>
        {!stations && !error && <p className="loading-state">Cargando…</p>}
        <ul className="ra-config-list">
          {visible.map((station) => (
            <li key={station.id}>
              <div>
                <strong>{station.name}</strong>
                <span className="ra-muted">
                  {station.receivers.length === 0 ? 'Sin receptores' : station.receivers.map((r) => r.name).join(', ')}
                  {station.vehicles_ready > 0 ? ` · ${station.vehicles_ready} ${station.vehicles_ready === 1 ? 'móvil operativo' : 'móviles operativos'}` : ' · sin móviles operativos'}
                </span>
              </div>
              <button type="button" className="btn btn-outlined btn-sm" onClick={() => setEditing(station)}>
                <Icon name="users" size={14} /> Configurar
              </button>
            </li>
          ))}
          {stations && visible.length === 0 && <li className="ra-muted">No hay cuarteles para mostrar.</li>}
        </ul>
      </section>

      <section className="card" aria-label="Delegados">
        <div className="ra-list-head">
          <h2 className="ra-section-title">Delegados autorizados</h2>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setGranting(true)}>
            <Icon name="plus" size={14} /> Autorizar delegado
          </button>
        </div>
        {delegates && activeDelegates.length === 0 && <p className="ra-muted">No hay delegados autorizados.</p>}
        <ul className="ra-config-list">
          {activeDelegates.map((row) => (
            <li key={row.id}>
              <div>
                <strong>{row.name}</strong>
                <span className="ra-muted">
                  Desde {formatDateTime(row.granted_at)}
                  {row.granted_by_name ? ` · por ${row.granted_by_name}` : ''}
                  {row.note ? ` · ${row.note}` : ''}
                </span>
              </div>
              <button type="button" className="btn btn-danger-outline btn-sm" onClick={() => revoke(row)}>
                Revocar
              </button>
            </li>
          ))}
        </ul>
        {pastDelegates.length > 0 && (
          <details className="ra-past">
            <summary>Autorizaciones anteriores ({pastDelegates.length})</summary>
            <ul className="ra-config-list">
              {pastDelegates.map((row) => (
                <li key={row.id}>
                  <div>
                    <strong>{row.name}</strong>
                    <span className="ra-muted">
                      {formatDateTime(row.granted_at)} → revocada {formatDateTime(row.revoked_at)}
                      {row.revoked_by_name ? ` por ${row.revoked_by_name}` : ''}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {editing && (
        <ReceiverPickerModal
          stationId={editing.id}
          stationName={editing.name}
          onClose={() => setEditing(null)}
          onConfirm={async (ids) => {
            await setStationReceivers(editing.id, ids)
            setEditing(null)
            setNotice(`Receptores de ${editing.name} actualizados.`)
            void load()
          }}
        />
      )}
      {granting && (
        <GrantDelegateModal
          onClose={() => setGranting(false)}
          onDone={(name) => {
            setGranting(false)
            setNotice(`${name} quedó autorizado como delegado.`)
            void load()
          }}
        />
      )}
    </div>
  )
}

// Todas las pantallas del módulo comparten el encabezado y el menú de la aplicación.
export default function AlertasConfiguracionPage() {
  return (
    <AppShell title="Alertas Regionales">
      <AlertasConfiguracionPageContent />
    </AppShell>
  )
}
