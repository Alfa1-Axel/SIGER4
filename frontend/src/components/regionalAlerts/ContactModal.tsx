import { useState } from 'react'
import type { FormEvent } from 'react'
import { AlertModal } from './AlertModal'
import { registerContact } from '../../lib/api/regionalAlerts'
import type { AlertStation, ContactInput } from '../../lib/api/regionalAlerts'
import { describeSupabaseError } from '../../lib/api/errors'

interface ContactModalProps {
  station: AlertStation
  onClose: () => void
  onDone: (resolved: boolean) => void
}

const CHANNELS: Array<{ value: ContactInput['channel']; label: string }> = [
  { value: 'llamada', label: 'Llamada telefónica' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'otro', label: 'Otro medio' },
]

const OUTCOMES: Array<{ value: ContactInput['outcome']; label: string }> = [
  { value: 'respondido', label: 'Respondió' },
  { value: 'sin_respuesta', label: 'No respondió' },
  { value: 'delegado', label: 'Delegó en otra persona' },
  { value: 'otro', label: 'Otro resultado (explicar)' },
]

// Registro del contacto manual con un cuartel sin respuesta. Mientras no haya un contacto registrado, la advertencia de la
// consola sigue pendiente; al registrarlo (cualquiera sea el resultado) queda la constancia y la advertencia deja de estar
// pendiente. El cuartel sigue "Sin respuesta" y los avisos siguen hasta que alguien confirme la recepción.
export function ContactModal({ station, onClose, onDone }: ContactModalProps) {
  const [channel, setChannel] = useState<ContactInput['channel']>('llamada')
  const [outcome, setOutcome] = useState<ContactInput['outcome']>('respondido')
  const [person, setPerson] = useState('')
  const [delegatedTo, setDelegatedTo] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (outcome === 'delegado' && !delegatedTo.trim()) {
      setError('Indicá a quién se delegó.')
      return
    }
    if (outcome === 'otro' && !notes.trim()) {
      setError('Explicá el resultado del contacto.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await registerContact(station.id, { channel, outcome, contact_person: person, delegated_to: delegatedTo, notes })
      onDone(result.resolved)
    } catch (err) {
      setError(describeSupabaseError(err, 'No pudimos registrar el contacto.'))
      setBusy(false)
    }
  }

  return (
    <AlertModal title={`Registrar contacto con ${station.station_name}`} onClose={onClose} locked={busy}>
      <form onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="ra-contact-channel">Medio</label>
          <select id="ra-contact-channel" value={channel} onChange={(event) => setChannel(event.target.value as ContactInput['channel'])} disabled={busy}>
            {CHANNELS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ra-contact-outcome">Resultado</label>
          <select id="ra-contact-outcome" value={outcome} onChange={(event) => setOutcome(event.target.value as ContactInput['outcome'])} disabled={busy}>
            {OUTCOMES.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ra-contact-person">Con quién hablaste (opcional)</label>
          <input id="ra-contact-person" type="text" maxLength={120} value={person} onChange={(event) => setPerson(event.target.value)} disabled={busy} />
        </div>
        {outcome === 'delegado' && (
          <div className="field">
            <label htmlFor="ra-contact-delegated">Persona a quien se delegó</label>
            <input id="ra-contact-delegated" type="text" maxLength={120} value={delegatedTo} onChange={(event) => setDelegatedTo(event.target.value)} disabled={busy} />
          </div>
        )}
        <div className="field">
          <label htmlFor="ra-contact-notes">{outcome === 'otro' ? 'Explicación' : 'Observaciones (opcional)'}</label>
          <textarea id="ra-contact-notes" rows={3} maxLength={500} value={notes} onChange={(event) => setNotes(event.target.value)} disabled={busy} />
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
            {busy ? 'Guardando…' : 'Registrar contacto'}
          </button>
        </div>
      </form>
    </AlertModal>
  )
}
