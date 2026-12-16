import { useState } from 'react'
import type { FormEvent } from 'react'
import { AlertModal } from './AlertModal'
import { describeSupabaseError } from '../../lib/api/errors'

interface ReasonModalProps {
  title: string
  description?: string
  confirmLabel: string
  reasonLabel?: string
  required?: boolean
  danger?: boolean
  onClose: () => void
  onConfirm: (reason: string) => Promise<void> | void
}

// Confirmación con un motivo (obligatorio o no) para las acciones de la convocatoria: levantar, finalizar, reabrir una ficha.
export function ReasonModal({ title, description, confirmLabel, reasonLabel = 'Motivo (opcional)', required = false, danger = false, onClose, onConfirm }: ReasonModalProps) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (required && !reason.trim()) {
      setError('Escribí el motivo.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await onConfirm(reason.trim())
    } catch (err) {
      setError(describeSupabaseError(err))
      setBusy(false)
    }
  }

  return (
    <AlertModal title={title} onClose={onClose} locked={busy}>
      <form onSubmit={submit} noValidate>
        {description && (
          <p className="modal-body" style={{ marginTop: 0 }}>
            {description}
          </p>
        )}
        <div className="field">
          <label htmlFor="ra-reason">{reasonLabel}</label>
          <textarea id="ra-reason" rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} disabled={busy} />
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
          <button type="submit" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy}>
            {busy ? 'Guardando…' : confirmLabel}
          </button>
        </div>
      </form>
    </AlertModal>
  )
}
