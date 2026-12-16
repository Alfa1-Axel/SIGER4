import { useEffect, useMemo, useState } from 'react'
import { AlertModal } from './AlertModal'
import { fetchReceiverCandidates, searchDirectory } from '../../lib/api/regionalAlerts'
import type { DirectoryPerson, ReceiverCandidate } from '../../lib/api/regionalAlerts'
import { describeSupabaseError } from '../../lib/api/errors'

interface ReceiverPickerModalProps {
  stationId: string
  stationName: string
  title?: string
  // Quiénes están elegidos al abrir (ids de perfil). Si no se pasa, parte de los configurados del cuartel.
  initial?: string[]
  confirmLabel?: string
  onClose: () => void
  // Recibe los ids elegidos. Puede ser asíncrono: mientras guarda, el cuadro queda bloqueado.
  onConfirm: (profileIds: string[]) => Promise<void> | void
}

// Elegir quiénes reciben el aviso de un cuartel: integrantes del cuartel, más (para la Coordinación) otras personas del
// directorio, por ejemplo un oficial de otro cuartel o el propio coordinador. La base vuelve a comprobar quién puede ser receptor.
export function ReceiverPickerModal({ stationId, stationName, title, initial, confirmLabel = 'Guardar receptores', onClose, onConfirm }: ReceiverPickerModalProps) {
  const [candidates, setCandidates] = useState<ReceiverCandidate[] | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [extra, setExtra] = useState<DirectoryPerson[]>([])
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<DirectoryPerson[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    fetchReceiverCandidates(stationId)
      .then((rows) => {
        if (!active) return
        setCandidates(rows)
        setSelected(new Set(initial ?? rows.filter((r) => r.configured).map((r) => r.profile_id)))
      })
      .catch((err) => active && setError(describeSupabaseError(err, 'No pudimos cargar las personas del cuartel.')))
    return () => {
      active = false
    }
    // Se carga una vez al abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stationId])

  // Búsqueda en el directorio (con una pausa corta para no consultar en cada letra).
  useEffect(() => {
    const text = query.trim()
    if (text.length < 3) {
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
  }, [query])

  const known = useMemo(() => new Set((candidates ?? []).map((c) => c.profile_id)), [candidates])
  const extraShown = extra.filter((p) => !known.has(p.profile_id))

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function addExtra(person: DirectoryPerson) {
    setExtra((prev) => (prev.some((p) => p.profile_id === person.profile_id) ? prev : [...prev, person]))
    setSelected((prev) => new Set(prev).add(person.profile_id))
    setQuery('')
    setResults([])
  }

  async function save() {
    setBusy(true)
    setError(null)
    try {
      await onConfirm(Array.from(selected))
    } catch (err) {
      setError(describeSupabaseError(err, 'No pudimos guardar los receptores.'))
      setBusy(false)
    }
  }

  return (
    <AlertModal title={title ?? `Receptores de ${stationName}`} onClose={onClose} wide locked={busy}>
      <p className="modal-body" style={{ marginTop: 0 }}>
        Las personas elegidas reciben el aviso de este cuartel. La primera que confirma queda como responsable y corta las repeticiones.
      </p>
      {!candidates && !error && <p className="loading-state">Cargando…</p>}
      {candidates && (
        <ul className="ra-pick-list">
          {candidates.map((person) => (
            <li key={person.profile_id}>
              <label className="ra-pick-item">
                <input type="checkbox" checked={selected.has(person.profile_id)} onChange={() => toggle(person.profile_id)} />
                <span>
                  <strong>{person.full_name}</strong>
                  <span className="ra-muted">
                    {[person.position, person.rank].filter(Boolean).join(' · ') || 'Sin cargo cargado'}
                    {!person.in_station ? ' · de otro cuartel' : ''}
                  </span>
                </span>
              </label>
            </li>
          ))}
          {extraShown.map((person) => (
            <li key={person.profile_id}>
              <label className="ra-pick-item">
                <input type="checkbox" checked={selected.has(person.profile_id)} onChange={() => toggle(person.profile_id)} />
                <span>
                  <strong>{person.full_name}</strong>
                  <span className="ra-muted">{[person.position, person.station_name].filter(Boolean).join(' · ') || 'Del directorio'}</span>
                </span>
              </label>
            </li>
          ))}
          {candidates.length === 0 && extraShown.length === 0 && <li className="ra-muted">Este cuartel no tiene integrantes con acceso. Buscá a una persona abajo.</li>}
        </ul>
      )}
      <div className="field">
        <label htmlFor="ra-dir-search">Agregar a otra persona (nombre o apellido)</label>
        <input id="ra-dir-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" disabled={busy} />
        {results.length > 0 && (
          <ul className="ra-pick-results">
            {results.slice(0, 8).map((person) => (
              <li key={person.profile_id}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => addExtra(person)}>
                  {person.full_name}
                  <span className="ra-muted"> {[person.position, person.station_name].filter(Boolean).join(' · ')}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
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
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy || !candidates || selected.size === 0}>
          {busy ? 'Guardando…' : confirmLabel}
        </button>
      </div>
      {selected.size === 0 && candidates && <p className="field-help">Elegí al menos una persona.</p>}
    </AlertModal>
  )
}
