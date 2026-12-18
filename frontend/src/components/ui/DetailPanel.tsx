import { useEffect, useRef } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from './Icon'

interface DetailPanelProps {
  title: string
  subtitle?: string
  /** Ficha completa: la misma pantalla de siempre, con su ruta, sus permisos y sus acciones. */
  fullHref: string
  fullLabel: string
  onClose: () => void
  children: ReactNode
}

// Vista rápida a la derecha de una lista (escritorio con puntero fino). Solo muestra datos que la lista ya cargó: no pide nada nuevo
// ni ofrece acciones que cambien datos; para eso está la ficha completa. El foco pasa al título al abrir y Escape cierra.
export function DetailPanel({ title, subtitle, fullHref, fullLabel, onClose, children }: DetailPanelProps) {
  const panel = useRef<HTMLElement>(null)

  useEffect(() => {
    panel.current?.querySelector<HTMLElement>('.detail-panel-title')?.focus({ preventScroll: true })
  }, [title])

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
    }
  }

  return (
    <aside ref={panel} className="detail-panel" aria-label={`Vista rápida: ${title}`} onKeyDown={onKeyDown} data-testid="detail-panel">
      <header className="detail-panel-head">
        <div className="u-min-w-0">
          <h2 tabIndex={-1} className="detail-panel-title">
            {title}
          </h2>
          {subtitle && <p className="detail-panel-subtitle">{subtitle}</p>}
        </div>
        <button type="button" className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Cerrar vista rápida">
          <Icon name="close" size={18} />
        </button>
      </header>
      <div className="detail-panel-body">{children}</div>
      <Link to={fullHref} className="btn btn-primary btn-block">
        {fullLabel}
      </Link>
    </aside>
  )
}
