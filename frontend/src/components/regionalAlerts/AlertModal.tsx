import { useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../ui/Icon'
import { useDialogFocus } from '../../hooks/useDialogFocus'

interface AlertModalProps {
  title: string
  onClose: () => void
  children: ReactNode
  // Más ancho para listas largas (receptores, fichas).
  wide?: boolean
  // Mientras se guarda no se cierra por error con un toque fuera del cuadro.
  locked?: boolean
}

// Cuadro de diálogo de Alertas Regionales: portal al <body>, foco atrapado, Escape y toque fuera lo cierran (salvo `locked`).
export function AlertModal({ title, onClose, children, wide = false, locked = false }: AlertModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(dialogRef, () => {
    if (!locked) onClose()
  })
  return createPortal(
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={title} className="modal-overlay" onClick={() => !locked && onClose()}>
      <div className={`modal${wide ? ' ra-modal-wide' : ''}`} onClick={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">{title}</h2>
          <button type="button" className="btn btn-icon btn-sm btn-ghost" onClick={onClose} aria-label="Cerrar" disabled={locked}>
            <Icon name="close" size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  )
}
