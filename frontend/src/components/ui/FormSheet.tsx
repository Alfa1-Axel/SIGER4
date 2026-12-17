import { useCallback, useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'
import { useConfirm } from '../../hooks/useConfirm'
import { useDialogFocus } from '../../hooks/useDialogFocus'

interface FormSheetProps {
  title: string
  subtitle?: string
  // Hay datos cargados sin guardar: cerrar pide confirmación.
  dirty?: boolean
  // Mientras se guarda no se puede cerrar.
  busy?: boolean
  // Qué le pasa a lo cargado si sale; se muestra en la confirmación de salida.
  discardMessage?: string
  onClose: () => void
  // Aviso fijo debajo del encabezado (por ejemplo la leyenda de un simulacro).
  banner?: ReactNode
  // Acciones principales: quedan fijas abajo, siempre a la vista y por encima del teclado.
  footer: ReactNode
  children: ReactNode
}

// Formulario de pantalla completa para el celular (y un panel ancho en la computadora). Encabezado con el título y el botón de
// cerrar siempre a la vista, contenido que se desplaza por dentro y acciones fijas abajo:
//   - la altura sigue a la parte visible de la pantalla (100dvh y, si el sistema lo informa, la parte que deja libre el teclado),
//     así el teclado no tapa las acciones y la barra del navegador no corta nada;
//   - respeta las zonas seguras del teléfono (muesca arriba, barra de gestos abajo);
//   - el fondo no se desplaza ni se puede tocar (inert) y el foco queda adentro;
//   - cerrar con datos sin guardar pide confirmación.
// Va montado por portal en <body>, por encima del resto de la aplicación y por debajo de los diálogos de confirmación.
export function FormSheet({ title, subtitle, dirty = false, busy = false, discardMessage, onClose, banner, footer, children }: FormSheetProps) {
  const confirm = useConfirm()
  const overlayRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const titleId = 'form-sheet-title'

  const requestClose = useCallback(async () => {
    if (busy) return
    if (dirty) {
      const ok = await confirm({
        title: '¿Salir sin guardar?',
        message: discardMessage ?? 'Si salís ahora, se pierde lo que cargaste.',
        confirmLabel: 'Salir',
        tone: 'danger',
      })
      if (!ok) return
    }
    onClose()
  }, [busy, dirty, confirm, discardMessage, onClose])

  useDialogFocus(dialogRef, () => void requestClose())

  // La altura sigue a la parte visible: con el teclado abierto en iPhone la pantalla se achica pero la ventana no, y el teclado
  // taparía las acciones. Cuando el teclado aparece, el campo que se está escribiendo se lleva a la vista.
  useEffect(() => {
    const overlay = overlayRef.current
    const viewport = typeof window !== 'undefined' ? window.visualViewport : null
    if (!overlay || !viewport) return
    let frame = 0
    const apply = () => {
      frame = 0
      if (viewport.scale > 1.01) {
        // Con zoom de pellizco la parte visible no es la pantalla: se vuelve al tamaño completo.
        overlay.style.top = ''
        overlay.style.bottom = ''
        overlay.style.height = ''
      } else {
        overlay.style.top = `${Math.round(viewport.offsetTop)}px`
        overlay.style.bottom = 'auto'
        overlay.style.height = `${Math.round(viewport.height)}px`
      }
      const active = document.activeElement
      if (active instanceof HTMLElement && bodyRef.current?.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) {
        active.scrollIntoView({ block: 'center', behavior: 'auto' })
      }
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(apply)
    }
    apply()
    viewport.addEventListener('resize', schedule)
    viewport.addEventListener('scroll', schedule)
    return () => {
      viewport.removeEventListener('resize', schedule)
      viewport.removeEventListener('scroll', schedule)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [])

  return createPortal(
    <div ref={overlayRef} className="form-sheet-overlay" onMouseDown={(event) => event.target === event.currentTarget && void requestClose()}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className="form-sheet">
        <header className="form-sheet-head">
          <div className="form-sheet-titles">
            <h2 id={titleId} className="form-sheet-title">
              {title}
            </h2>
            {subtitle && <p className="form-sheet-subtitle">{subtitle}</p>}
          </div>
          <button type="button" className="btn btn-icon btn-ghost form-sheet-close" onClick={() => void requestClose()} aria-label="Cerrar" disabled={busy}>
            <Icon name="close" size={20} />
          </button>
        </header>
        {banner && <div className="form-sheet-banner">{banner}</div>}
        <div ref={bodyRef} className="form-sheet-body">
          {children}
        </div>
        <footer className="form-sheet-foot">{footer}</footer>
      </div>
    </div>,
    document.body,
  )
}
