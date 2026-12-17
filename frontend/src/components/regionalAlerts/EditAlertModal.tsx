import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { FormSheet } from '../ui/FormSheet'
import { LocationFields } from './LocationFields'
import { updateAlert } from '../../lib/api/regionalAlerts'
import type { AlertData } from '../../lib/api/regionalAlerts'
import { describeSupabaseError } from '../../lib/api/errors'
import { parseLocationLink } from '../../lib/locationLink'

interface EditAlertModalProps {
  alert: AlertData
  onClose: () => void
  onDone: (changed: boolean) => void
}

const FORM_ID = 'ra-edit-form'

// Edita los datos de la convocatoria (no el tipo ni los cuarteles). Cada cambio queda en la historia con lo anterior y lo nuevo, y
// si otra persona la modificó mientras tanto la base lo avisa en vez de pisar su cambio. Se abre a pantalla completa en el celular.
//
// Ubicación: solo enlace y referencia. Las coordenadas que ya tenga la convocatoria no se tocan salvo que cambie el enlace; si
// cambia, se toman del enlace nuevo (o quedan vacías), para que no quede una ubicación vieja que contradiga al enlace.
export function EditAlertModal({ alert, onClose, onDone }: EditAlertModalProps) {
  const [description, setDescription] = useState(alert.description)
  const [collaboration, setCollaboration] = useState(alert.collaboration_needed ?? '')
  const [reference, setReference] = useState(alert.reference_point ?? '')
  const [url, setUrl] = useState(alert.location_url ?? '')
  const [instructions, setInstructions] = useState(alert.general_instructions ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const link = useMemo(() => parseLocationLink(url), [url])
  const linkError = link && !link.ok ? link.reason : null
  const urlChanged = url.trim() !== (alert.location_url ?? '').trim()
  const dirty =
    description !== alert.description || collaboration !== (alert.collaboration_needed ?? '') || reference !== (alert.reference_point ?? '') || urlChanged || instructions !== (alert.general_instructions ?? '')

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!description.trim()) {
      setError('Escribí qué ocurre.')
      return
    }
    if (linkError) {
      setError(linkError)
      return
    }
    const location = link && link.ok ? link.value : null
    setBusy(true)
    setError(null)
    try {
      const result = await updateAlert(
        alert.id,
        {
          description: description.trim(),
          collaboration_needed: collaboration.trim(),
          reference_point: reference.trim(),
          location_url: location?.url ?? '',
          ...(urlChanged ? { latitude: location?.latitude ?? null, longitude: location?.longitude ?? null } : {}),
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
    <FormSheet
      title="Editar datos de la convocatoria"
      dirty={dirty}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <button type="submit" form={FORM_ID} className="btn btn-primary btn-lg grow" disabled={busy}>
            {busy ? 'Guardando…' : 'Guardar cambios'}
          </button>
          <button type="button" className="btn btn-outlined btn-lg" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
        </>
      }
    >
      <form id={FORM_ID} className="ra-form" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="ra-ed-desc">Qué ocurre</label>
          <textarea id="ra-ed-desc" rows={3} maxLength={1000} value={description} onChange={(event) => setDescription(event.target.value)} disabled={busy} />
        </div>
        <div className="field">
          <label htmlFor="ra-ed-collab">Colaboración necesaria</label>
          <textarea id="ra-ed-collab" rows={2} maxLength={1000} value={collaboration} onChange={(event) => setCollaboration(event.target.value)} disabled={busy} />
        </div>
        <LocationFields url={url} reference={reference} onUrl={setUrl} onReference={setReference} disabled={busy} urlError={linkError} />
        <div className="field">
          <label htmlFor="ra-ed-instr">Instrucciones generales</label>
          <textarea id="ra-ed-instr" rows={3} maxLength={1500} value={instructions} onChange={(event) => setInstructions(event.target.value)} disabled={busy} />
        </div>
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </FormSheet>
  )
}
