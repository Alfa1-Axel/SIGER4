import { useEffect, useMemo, useState } from 'react'
import { AlertModal } from './AlertModal'
import { StationSelector } from './StationSelector'
import { choicesToPayload, stationsWithoutReceivers } from '../../lib/regionalAlertForms'
import type { StationChoices } from '../../lib/regionalAlertForms'
import { addAlertStations, fetchStationsOverview } from '../../lib/api/regionalAlerts'
import type { AlertData, AlertStation, StationOverview } from '../../lib/api/regionalAlerts'
import { describeSupabaseError } from '../../lib/api/errors'

interface AddStationsModalProps {
  alert: AlertData
  current: AlertStation[]
  onClose: () => void
  onDone: (added: number) => void
}

// Suma cuarteles a una convocatoria en curso (o a un borrador). Los cuarteles nuevos reciben el aviso de inmediato.
export function AddStationsModal({ alert, current, onClose, onDone }: AddStationsModalProps) {
  const [stations, setStations] = useState<StationOverview[] | null>(null)
  const [choices, setChoices] = useState<StationChoices>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const drill = alert.kind === 'simulacro'

  useEffect(() => {
    let active = true
    fetchStationsOverview()
      .then((rows) => active && setStations(rows))
      .catch((err) => active && setError(describeSupabaseError(err, 'No pudimos cargar los cuarteles.')))
    return () => {
      active = false
    }
  }, [])

  // Un cuartel con alerta viva en esta convocatoria no se agrega de nuevo.
  const excluded = useMemo(() => new Set(current.filter((s) => s.station_id && s.lifted_at === null && s.state !== 'levantada').map((s) => s.station_id as string)), [current])

  async function submit() {
    const missing = stations ? stationsWithoutReceivers(choices, stations, drill) : []
    if (missing.length > 0) {
      setError(`Sin receptores: ${missing.join(', ')}. Elegí al menos uno para cada cuartel.`)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await addAlertStations(alert.id, choicesToPayload(choices))
      onDone(result.added)
    } catch (err) {
      setError(describeSupabaseError(err, 'No pudimos agregar los cuarteles.'))
      setBusy(false)
    }
  }

  const chosen = Object.keys(choices).length

  return (
    <AlertModal title="Agregar cuarteles" onClose={onClose} wide locked={busy}>
      {!stations && !error && <p className="loading-state">Cargando cuarteles…</p>}
      {stations && <StationSelector stations={stations} value={choices} onChange={setChoices} drill={drill} disabled={busy} excluded={excluded} />}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="btn btn-outlined" onClick={onClose} disabled={busy}>
          Cancelar
        </button>
        <button type="button" className="btn btn-primary" onClick={submit} disabled={busy || chosen === 0}>
          {busy ? 'Agregando…' : `Agregar ${chosen} ${chosen === 1 ? 'cuartel' : 'cuarteles'}`}
        </button>
      </div>
    </AlertModal>
  )
}
