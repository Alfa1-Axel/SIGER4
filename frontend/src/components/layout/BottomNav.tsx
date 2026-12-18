import { useEffect, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { navItemLabel } from './navigation'
import { Icon } from '../ui/Icon'
import { useNavContext } from '../../hooks/useNavContext'
import { useRegionalAlerts } from '../../hooks/useRegionalAlerts'
import { isTextEntry, moreIsActive, pickBottomNav } from '../../lib/sidebarMenu'

// Barra inferior del celular (<900 px): las cuatro funciones más usadas por quien mira (según sus permisos) y «Más», que abre el menú
// completo. Va DENTRO de la columna de la pantalla, debajo del contenido y del pie (no flota encima): por eso nunca tapa una acción
// ni un botón fijo de un formulario. Respeta el área segura del teléfono y se oculta mientras se escribe con el teclado del celular.
const SHORT_LABEL: Record<string, string> = {
  '/panel': 'Inicio',
  '/alertas-regionales': 'Alertas',
  '/departamentos': 'Deptos.',
  '/cuarteles': 'Cuarteles',
  '/mapa': 'Mapa',
  '/calendario': 'Agenda',
  '/escuela': 'Escuela',
  '/documentos': 'Archivos',
}

export function BottomNav({ onOpenMenu }: { onOpenMenu: () => void }) {
  const { navContext, visibleItems } = useNavContext()
  const { attention, control } = useRegionalAlerts()
  const { pathname } = useLocation()
  const [typing, setTyping] = useState(false)

  useEffect(() => {
    const coarse = window.matchMedia('(pointer: coarse)')
    const update = () => {
      const el = document.activeElement as HTMLElement | null
      const entering = Boolean(el) && isTextEntry(el!.tagName, el!.getAttribute('type'), el!.isContentEditable)
      const viewport = window.visualViewport
      const keyboardOpen = Boolean(viewport) && viewport!.height < window.innerHeight * 0.75
      setTyping(coarse.matches && (entering || keyboardOpen))
    }
    document.addEventListener('focusin', update)
    document.addEventListener('focusout', () => window.setTimeout(update, 0))
    window.visualViewport?.addEventListener('resize', update)
    return () => {
      document.removeEventListener('focusin', update)
      window.visualViewport?.removeEventListener('resize', update)
    }
  }, [])

  const picked = pickBottomNav(
    visibleItems.map((item) => item.to),
    navContext.departmentOnly,
  )
  const items = picked.map((path) => visibleItems.find((item) => item.to === path)).filter((item): item is NonNullable<typeof item> => Boolean(item))
  const alertsCount = attention.length > 0 ? attention.length : control.open
  const moreActive = moreIsActive(pathname, picked)

  return (
    <nav className={`bottom-nav${typing ? ' is-hidden' : ''}`} aria-label="Acceso rápido">
      {items.map((item) => {
        const label = navItemLabel(item, navContext)
        const count = item.to === '/alertas-regionales' ? alertsCount : 0
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/panel'}
            aria-label={count > 0 ? `${label}: ${count} ${count === 1 ? 'pendiente' : 'pendientes'}` : label}
            className={({ isActive }) => `bottom-nav-link${isActive || (item.to === '/panel' && pathname === '/pendientes') ? ' active' : ''}`}
          >
            <span className="bottom-nav-icon">
              <Icon name={item.icon} size={20} />
              {count > 0 && (
                <span className="bottom-nav-badge" aria-hidden="true">
                  {count > 99 ? '99+' : count}
                </span>
              )}
            </span>
            <span className="bottom-nav-label">{SHORT_LABEL[item.to] ?? label}</span>
          </NavLink>
        )
      })}
      <button type="button" className={`bottom-nav-link${moreActive ? ' active' : ''}`} aria-label="Más: abrir el menú completo" aria-haspopup="dialog" onClick={onOpenMenu}>
        <span className="bottom-nav-icon">
          <Icon name="menu" size={20} />
        </span>
        <span className="bottom-nav-label">Más</span>
      </button>
    </nav>
  )
}
