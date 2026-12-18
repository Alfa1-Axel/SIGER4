import { useCallback, useEffect, useRef, useState } from 'react'
import type { FocusEvent as ReactFocusEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { NAV_ITEMS, NAV_SECTIONS, navItemLabel } from './navigation'
import { Icon } from '../ui/Icon'
import { useAuth } from '../../hooks/useAuth'
import { useRegionalAlerts } from '../../hooks/useRegionalAlerts'
import { useNavContext } from '../../hooks/useNavContext'
import { useDialogFocus } from '../../hooks/useDialogFocus'
import { ALERTS_PATH } from '../../lib/regionalAlerts'
import { MENU_CLOSE_DELAY_MS, shouldCloseOnPointerLeave } from '../../lib/sidebarMenu'

function UserAvatar({ avatarUrl }: { avatarUrl: string | null | undefined }) {
  if (avatarUrl) return <img src={avatarUrl} alt="" className="avatar u-size-28" />
  return (
    <span className="avatar avatar-placeholder u-size-28" aria-hidden="true">
      <Icon name="user" size={14} />
    </span>
  )
}

interface SidebarProps {
  open: boolean
  onClose: () => void
  // true cuando es el menú desplegable del celular (no la columna de escritorio).
  modal?: boolean
}

// ¿Hay un puntero fino con hover (mouse, trackpad)? En una pantalla táctil el menú de escritorio se abre con un toque.
function usePointerHover(): boolean {
  const [hover, setHover] = useState(() => typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches)
  useEffect(() => {
    const query = window.matchMedia('(hover: hover) and (pointer: fine)')
    const change = (event: { matches: boolean }) => setHover(event.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  return hover
}

// En escritorio (≥900px) el menú es una columna de íconos de 64 px que se EXPANDE sobre el contenido (no lo desplaza): con mouse al
// entrar el puntero (abre en 200 ms; al salir espera 90 ms y cierra en 160 ms; si el puntero vuelve, se cancela el cierre; pasar
// entre opciones no lo cierra) y con teclado mientras el foco esté adentro; Escape lo cierra. En pantallas táctiles se abre con un
// toque en el botón de la columna y se cierra al tocar afuera. En el celular (<900px) es un cajón que se desliza (con la barra
// inferior de acceso rápido, ver BottomNav). Cada opción lleva su nombre accesible aunque el texto no se vea.
export function Sidebar({ open, onClose, modal = false }: SidebarProps) {
  const { profile, signOut } = useAuth()
  const { attention, control } = useRegionalAlerts()
  const { navContext, visibleItems } = useNavContext()
  // Contador real de Alertas Regionales: las que esta persona tiene que atender o, si opera las convocatorias, las que están abiertas.
  const alertsCount = attention.length > 0 ? attention.length : control.open
  const navRef = useRef<HTMLElement>(null)
  const asideRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const { pathname } = useLocation()
  const [leaving, setLeaving] = useState(false)
  const pointerHover = usePointerHover()
  // Columna expandida (solo escritorio). `pinned`: abierta con un toque (pantallas táctiles).
  const [hovering, setHovering] = useState(false)
  const [focusInside, setFocusInside] = useState(false)
  const [pinned, setPinned] = useState(false)
  // Escape cierra aunque el foco siga adentro; vuelve a abrir recién cuando el foco sale y entra de nuevo.
  const [escaped, setEscaped] = useState(false)
  const closeTimer = useRef<number | null>(null)
  const expanded = !modal && (pinned || hovering || (focusInside && !escaped))

  const clearCloseTimer = useCallback(() => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
  }, [])
  useEffect(() => clearCloseTimer, [clearCloseTimer])

  function onPointerEnter(event: ReactPointerEvent) {
    if (modal || event.pointerType !== 'mouse') return
    clearCloseTimer()
    setEscaped(false)
    setHovering(true)
  }

  function onPointerLeave(event: ReactPointerEvent) {
    if (modal || event.pointerType !== 'mouse') return
    clearCloseTimer()
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null
      // Con el foco del teclado adentro se queda abierta (un clic con el mouse no cuenta como foco del teclado).
      const keyboardInside = Boolean(asideRef.current?.querySelector(':focus-visible'))
      if (shouldCloseOnPointerLeave({ keyboardFocusInside: keyboardInside })) setHovering(false)
    }, MENU_CLOSE_DELAY_MS)
  }

  function onFocusCapture() {
    if (modal) return
    clearCloseTimer()
    if (asideRef.current?.querySelector(':focus-visible')) setFocusInside(true)
  }

  function onBlurCapture(event: ReactFocusEvent) {
    if (modal) return
    const next = event.relatedTarget as Node | null
    if (next && asideRef.current?.contains(next)) return
    setFocusInside(false)
    setEscaped(false)
  }

  function onKeyDown(event: ReactKeyboardEvent) {
    if (modal || event.key !== 'Escape' || !expanded) return
    setHovering(false)
    setPinned(false)
    setEscaped(true)
    clearCloseTimer()
  }

  // Un toque en la columna (pantallas táctiles) la abre; tocar afuera, la cierra.
  useEffect(() => {
    if (!pinned) return
    const away = (event: { target: unknown }) => {
      if (asideRef.current && event.target instanceof Node && !asideRef.current.contains(event.target)) setPinned(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [pinned])

  // Al pasar al celular (o volver) no queda ningún estado de la columna a medias.
  useEffect(() => {
    if (!modal) return
    setHovering(false)
    setFocusInside(false)
    setPinned(false)
    setEscaped(false)
  }, [modal])

  function collapse() {
    setHovering(false)
    setPinned(false)
    clearCloseTimer()
    onClose()
  }

  // Cerrar sesión: el botón avisa que está cerrando y la pantalla baja de intensidad (body.is-leaving); sin doble toque.
  async function handleSignOut() {
    if (leaving) return
    setLeaving(true)
    document.body.classList.add('is-leaving')
    try {
      await signOut()
    } finally {
      document.body.classList.remove('is-leaving')
      setLeaving(false)
    }
  }

  // Menú del celular cerrado: queda fuera de la pantalla y también fuera del alcance del teclado y del
  // lector de pantalla (antes el Tab entraba a enlaces que no se veían).
  useEffect(() => {
    const aside = asideRef.current
    if (!aside) return
    if (modal && !open) aside.setAttribute('inert', '')
    else aside.removeAttribute('inert')
  }, [modal, open])

  // Va después del efecto de arriba: al abrir, primero se le quita el inert y recién ahí se le da el foco.
  // Menú del celular abierto: Escape lo cierra, el foco queda adentro y vuelve al botón que lo abrió.
  useDialogFocus(asideRef, onClose, closeRef, modal && open)

  // Con muchos ítems (Informática) el menú scrollea: si el ítem activo quedó
  // fuera de vista, se lo centra moviendo solo el menú, no la página. Los ítems
  // visibles dependen de los permisos, que pueden llegar después de montarse el
  // menú: se vuelve a calcular cuando cambia la cantidad (si no, el ítem activo
  // quedaba tapado por el bloque de la cuenta).
  useEffect(() => {
    const nav = navRef.current
    const active = nav?.querySelector<HTMLElement>('.sidebar-link.active')
    if (!nav || !active) return
    const navBox = nav.getBoundingClientRect()
    const box = active.getBoundingClientRect()
    if (box.top < navBox.top || box.bottom > navBox.bottom) {
      nav.scrollTop += box.top - navBox.top - (navBox.height - box.height) / 2
    }
  }, [pathname, open, visibleItems.length, expanded])

  return (
    <aside
      ref={asideRef}
      className={`app-sidebar${open ? ' open' : ''}${expanded ? ' is-expanded' : ''}`}
      data-expanded={modal ? undefined : expanded ? 'true' : 'false'}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onFocusCapture={onFocusCapture}
      onBlurCapture={onBlurCapture}
      onKeyDown={onKeyDown}
      {...(modal && open ? { role: 'dialog', 'aria-modal': true, 'aria-label': 'Menú' } : {})}
    >
      <div className="sidebar-brand-row">
        <Link to="/panel" className="sidebar-brand" aria-label="SIGER4: ir al inicio" title="SIGER4: ir al inicio" onClick={collapse}>
          <img src="/logos/logo-escuela.png" alt="" />
          <span className="sidebar-brand-text">SIGER4</span>
        </Link>
        <button ref={closeRef} type="button" className="btn btn-icon btn-ghost sidebar-close-button" onClick={onClose} aria-label="Cerrar menú">
          <Icon name="close" size={18} />
        </button>
      </div>
      {!modal && !pointerHover && (
        <button
          type="button"
          className="btn btn-icon btn-ghost sidebar-rail-toggle"
          aria-label={pinned ? 'Cerrar el menú' : 'Abrir el menú'}
          aria-expanded={pinned}
          onClick={() => setPinned((value) => !value)}
        >
          <Icon name={pinned ? 'close' : 'menu'} size={18} />
        </button>
      )}

      <nav ref={navRef} className="sidebar-nav" aria-label="Menú principal">
        {NAV_SECTIONS.map((section) => {
          const items = visibleItems.filter((item) => item.section === section)
          if (items.length === 0) return null
          return (
            <div key={section} className="sidebar-section">
              <span className="sidebar-section-title">{section}</span>
              {items.map((item) => {
                const label = navItemLabel(item, navContext)
                const count = item.to === ALERTS_PATH ? alertsCount : 0
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    // end: un ítem cuya ruta es prefijo de otro ítem (Usuarios /
                    // Nuevo usuario) no debe quedar activo en la ruta del otro.
                    end={NAV_ITEMS.some((other) => other.to !== item.to && other.to.startsWith(`${item.to}/`))}
                    onClick={collapse}
                    aria-label={count > 0 ? `${label}: ${count} ${count === 1 ? 'pendiente' : 'pendientes'}` : label}
                    title={label}
                    // Pendientes se abre desde el Inicio y no está en el menú: el Inicio sigue marcado.
                    className={({ isActive }) => `sidebar-link${isActive || (item.to === '/panel' && pathname === '/pendientes') ? ' active' : ''}`}
                  >
                    <Icon name={item.icon} size={18} />
                    <span className="sidebar-link-label">{label}</span>
                    {count > 0 && (
                      <span className="sidebar-badge" aria-hidden="true">
                        {count > 99 ? '99+' : count}
                      </span>
                    )}
                  </NavLink>
                )
              })}
            </div>
          )
        })}
      </nav>

      <div className="sidebar-footer">
        <Link to="/ajustes" className="sidebar-user" aria-label={`${profile?.full_name ?? 'Usuario'}: ir a mi perfil`} title="Mi perfil y ajustes" onClick={collapse}>
          <UserAvatar avatarUrl={profile?.avatar_url} />
          <span className="sidebar-user-name">{profile?.full_name ?? 'Usuario'}</span>
        </Link>
        <button
          type="button"
          className="btn btn-outlined btn-block sidebar-signout"
          onClick={() => void handleSignOut()}
          disabled={leaving}
          aria-busy={leaving || undefined}
          aria-label={leaving ? 'Cerrando sesión' : 'Cerrar sesión'}
          title="Cerrar sesión"
        >
          {!leaving && <Icon name="logout" size={16} />}
          <span className="sidebar-signout-text">{leaving ? 'Cerrando sesión…' : 'Cerrar sesión'}</span>
        </button>
      </div>
    </aside>
  )
}
