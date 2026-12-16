import { useState } from 'react'
import type { FormEvent } from 'react'
import { AlertModal } from './AlertModal'
import { updateAlert } from '../../lib/api/regionalAlerts'
import type { AlertData } from '../../lib/api/regionalAlerts'
import { describeSupabaseError } from '../../lib/api/errors'
import { normalizeUrl } from '../../lib/contact'

interface EditAlertModalProps {
  alert: AlertData
  onClose: () => void
  onDone: (changed: boolean) => void
}

function parseCoordinate(text: string, min: number, max: number): number | null | 'invalid' {
  const clean = text.trim().replace(',', '.')
  if (!clean) return null
  const value = Number(clean)
  if (!Number.isFinite(value) || value < min || value > max) return 'invalid'
  return value
}

// Edita los datos de la convocatoria (no el tipo ni los cuarteles). Cada cambio queda en la historia con lo anterior y lo nuevo, y
// si otra persona la modificó mientras tanto la base lo avisa en vez de pisar su cambio.
export function EditAlertModal({ alert, onClose, onDone }: EditAlertModalProps) {
  const [description, setDescription] = useState(alert.description)
  const [collaboration, setCollaboration] = useState(alert.collaboration_needed ?? '')
  const [reference, setReference] = useState(alert.reference_point ?? '')
  const [url, setUrl] = useState(alert.location_url ?? '')
  const [lat, setLat] = useState(alert.latitude === null ? '' : String(alert.latitude))
  const [lng, setLng] = useState(alert.longitude === null ? '' : String(alert.longitude))
  const [instructions, setInstructions] = useState(alert.general_instructions ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!description.trim()) {
      setError('Escribí qué ocurre.')
      return
    }
    const latitude = parseCoordinate(lat, -90, 90)
    const longitude = parseCoordinate(lng, -180, 180)
    if (latitude === 'invalid' || longitude === 'invalid') {
      setError('Las coordenadas no son válidas. Ejemplo: -31.63330 y -60.70000.')
      return
    }
    if ((latitude === null) !== (longitude === null)) {
      setError('Cargá latitud y longitud juntas, o dejá las dos vacías.')
      return
    }
    const cleanUrl = url.trim() ? normalizeUrl(url) : null
    if (url.trim() && !cleanUrl) {
      setError('El enlace de ubicación tiene que empezar con http:// o https://.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await updateAlert(
        alert.id,
        {
          description: description.trim(),
          collaboration_needed: collaboration.trim(),
          reference_point: reference.trim(),
          location_url: cleanUrl ?? '',
          latitude,
          longitude,
          general_instructions: instructions.trim(),
        },
        alert.version,
      )
      onDone(result.changed)
    } catch (err) {
      setError(describeSupabaseError(err, 'No pudimos guardar los cambios.'))
      setBusy(false)
    }
  }

  return (
    <AlertModal title="Editar datos de la convocatoria" onClose={onClose} wide locked={busy}>
      <form onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="ra-ed-desc">Qué ocurre</label>
          <textarea id="ra-ed-desc" rows={3} maxLength={1500} value={description} onChange={(event) => setDescription(event.target.value)} disabled={busy} />
        </div>
        <div className="field">
          <label htmlFor="ra-ed-collab">Colaboración necesaria</label>
          <textarea id="ra-ed-collab" rows={2} maxLength={1000} value={collaboration} onChange={(event) => setCollaboration(event.target.value)} disabled={busy} />
        </div>
        <div className="field">
          <label htmlFor="ra-ed-ref">Punto de referencia</label>
          <input id="ra-ed-ref" type="text" maxLength={300} value={reference} onChange={(event) => setReference(event.target.value)} disabled={busy} />
        </div>
        <div className="ra-two-cols">
          <div className="field">
            <label htmlFor="ra-ed-lat">Latitud</label>
            <input id="ra-ed-lat" type="text" inputMode="decimal" value={lat} onChange={(event) => setLat(event.target.value)} disabled={busy} />
          </div>
          <div className="field">
            <label htmlFor="ra-ed-lng">Longitud</label>
            <input id="ra-ed-lng" type="text" inputMode="decimal" value={lng} onChange={(event) => setLng(event.target.value)} disabled={busy} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="ra-ed-url">Enlace de ubicación</label>
          <input id="ra-ed-url" type="url" inputMode="url" maxLength={500} value={url} onChange={(event) => setUrl(event.target.value)} disabled={busy} placeholder="https://" />
        </div>
        <div className="field">
          <label htmlFor="ra-ed-instr">Instrucciones generales</label>
          <textarea id="ra-ed-instr" rows={3} maxLength={1500} value={instructions} onChange={(event) => setInstructions(event.target.value)} disabled={busy} />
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
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Guardando…' : 'Guardar cambios'}
          </button>
        </div>
      </form>
    </AlertModal>
  )
}
