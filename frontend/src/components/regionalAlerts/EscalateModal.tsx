import { useState } from 'react'
import type { FormEvent } from 'react'
import { AlertModal } from './AlertModal'
import { escalateToRed } from '../../lib/api/regionalAlerts'
import type { AlertData, AlertStation } from '../../lib/api/regionalAlerts'
import { describeSupabaseError } from '../../lib/api/errors'
import { parseLocationLink } from '../../lib/locationLink'
import { stationStateLabel } from '../../lib/regionalAlerts'

interface EscalateModalProps {
  alert: AlertData
  // Cuarteles que hoy están en amarilla y siguen activos.
  yellowStations: AlertStation[]
  // Cuarteles que arrancan marcados (por ejemplo, el que se tocó en la consola).
  preselected?: string[]
  onClose: () => void
  onDone: (count: number) => void
}

// Pasar a roja uno, varios o todos los cuarteles que están en amarilla. La instrucción extra de la roja se agrega a la general;
// el punto de referencia y el enlace de la roja pueden ser distintos a los de la convocatoria (por ejemplo, un punto de reunión).
export function EscalateModal({ alert, yellowStations, preselected, onClose, onDone }: EscalateModalProps) {
  const [chosen, setChosen] = useState<Set<string>>(new Set(preselected && preselected.length > 0 ? preselected : yellowStations.map((s) => s.id)))
  const [instructions, setInstructions] = useState('')
  const [reference, setReference] = useState('')
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function toggle(id: string) {
    setChosen((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (chosen.size === 0) {
      setError('Elegí al menos un cuartel.')
      return
    }
    const link = parseLocationLink(url)
    if (link && !link.ok) {
      setError(link.reason)
      return
    }
    const location = link && link.ok ? link.value : null
    setBusy(true)
    setError(null)
    try {
      const items = Array.from(chosen).map((id) => ({
        alert_station_id: id,
        red_instructions: instructions.trim() || undefined,
        red_reference_point: reference.trim() || undefined,
        red_location_url: location?.url,
        // Si el enlace trae coordenadas inequívocas se guardan por dentro; nunca se piden.
        red_latitude: location?.latitude ?? null,
        red_longitude: location?.longitude ?? null,
      }))
      const result = await escalateToRed(alert.id, items)
      onDone(result.escalated)
    } catch (err) {
      setError(describeSupabaseError(err, 'No pudimos pasar los cuarteles a roja.'))
      setBusy(false)
    }
  }

  return (
    <AlertModal title="Pasar a alerta roja" onClose={onClose} wide locked={busy}>
      <form onSubmit={submit} noValidate>
        <p className="modal-body" style={{ marginTop: 0 }}>
          Los cuarteles elegidos reciben una alerta roja distinta a la amarilla. Los que ya confirmaron la amarilla conservan su ficha de recursos.
        </p>
        <fieldset className="ra-fieldset">
          <legend>Cuarteles</legend>
          {yellowStations.length === 0 && <p className="ra-muted">No hay cuarteles en amarilla.</p>}
          {yellowStations.map((station) => (
            <label key={station.id} className="ra-pick-item">
              <input type="checkbox" checked={chosen.has(station.id)} onChange={() => toggle(station.id)} disabled={busy} />
              <span>
                <strong>{station.station_name}</strong>
                <span className="ra-muted">{stationStateLabel(station.state, station.level)}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="field">
          <label htmlFor="ra-esc-instr">Instrucción adicional de la roja (opcional)</label>
          <textarea id="ra-esc-instr" rows={3} maxLength={1000} value={instructions} onChange={(event) => setInstructions(event.target.value)} disabled={busy} />
        </div>
        <div className="field">
          <label htmlFor="ra-esc-ref">Referencia o indicaciones de la roja (opcional)</label>
          <input id="ra-esc-ref" type="text" maxLength={300} value={reference} onChange={(event) => setReference(event.target.value)} disabled={busy} />
        </div>
        <div className="field">
          <label htmlFor="ra-esc-url">Enlace de ubicación de la roja (opcional)</label>
          <input id="ra-esc-url" type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={500} value={url} onChange={(event) => setUrl(event.target.value)} disabled={busy} placeholder="Pegá el enlace del mapa" />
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
          <button type="submit" className="btn btn-danger" disabled={busy || chosen.size === 0}>
            {busy ? 'Enviando…' : `Pasar a roja (${chosen.size})`}
          </button>
        </div>
      </form>
    </AlertModal>
  )
}
