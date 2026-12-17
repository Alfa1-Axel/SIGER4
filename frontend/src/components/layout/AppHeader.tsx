import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Icon } from '../ui/Icon'
import { GlobalSearch } from '../GlobalSearch'
import { AlertIndicator } from '../regionalAlerts/AlertIndicator'
import { useAuth } from '../../hooks/useAuth'
import { useTheme } from '../../hooks/useTheme'
import { NOTIFICATIONS_CHANGED_EVENT, fetchUnreadNotificationCount } from '../../lib/api/notifications'

interface AppHeaderProps {
  title: string
  onOpenMenu: () => void
}

export function AppHeader({ title, onOpenMenu }: AppHeaderProps) {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const { theme, toggleTheme } = useTheme()
  const [unreadCount, setUnreadCount] = useState(0)
  const { pathname } = useLocation()
  const profileId = profile?.id ?? null
  const headerRef = useRef<HTMLElement>(null)
  const titleRef = useRef<HTMLElement>(null)

  // El título cabe en la fila de arriba cuando hay lugar; si no (un nombre largo como "Informática y
  // Estadística" en un celular, con los íconos a la derecha), pasa a una segunda fila de ancho
  // completo y se lee entero. Se decide por cálculo, no probando: se suma lo que necesita la fila
  // (botones de la izquierda, ancho del texto del título, huecos y zona de acciones) y se compara con
  // el ancho del encabezado. Ninguna de esas medidas depende de si el título está apilado, así que
  // el resultado es siempre el mismo (antes se medía quitando y poniendo la clase, y según el momento
  // el título quedaba recortado con puntos suspensivos hasta que alguna medición posterior lo corregía).
  // Corre antes de pintar y se repite cuando cambia el ancho del encabezado, el de la zona de acciones
  // (aparece el indicador de alerta o el contador de notificaciones) o la tipografía.
  useLayoutEffect(() => {
    const header = headerRef.current
    const el = titleRef.current
    if (!header || !el) return
    const lead = header.querySelector<HTMLElement>('.app-header-lead')
    const actions = header.querySelector<HTMLElement>('.app-header-actions')
    if (!lead || !actions) return
    const range = document.createRange()
    const measure = () => {
      range.selectNodeContents(el)
      const textWidth = range.getBoundingClientRect().width
      const headerStyle = window.getComputedStyle(header)
      const leadStyle = window.getComputedStyle(lead)
      const available = header.clientWidth - (parseFloat(headerStyle.paddingLeft) || 0) - (parseFloat(headerStyle.paddingRight) || 0)
      let fixed = 0
      let items = 1 // el título
      for (const child of Array.from(lead.children)) {
        if (child === el) continue
        const width = child.getBoundingClientRect().width
        if (width > 0) {
          fixed += width
          items += 1
        }
      }
      const leadGap = parseFloat(leadStyle.columnGap) || 0
      const headerGap = parseFloat(headerStyle.columnGap) || 0
      const needed = fixed + leadGap * (items - 1) + textWidth + headerGap + actions.getBoundingClientRect().width
      header.classList.toggle('app-header--stacked', needed > available + 0.1)
    }
    measure()
    let frame = 0
    const remeasure = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        measure()
      })
    }
    window.addEventListener('resize', remeasure)
    // Se vuelve a calcular si cambia el ancho del encabezado o de la zona de acciones. Solo el ancho: el alto del
    // encabezado cambia al apilarse el título y no influye en la decisión. Se difiere un cuadro para no provocar
    // avisos de "ResizeObserver loop".
    const widths = new Map<unknown, number>()
    const observer =
      typeof window.ResizeObserver !== 'undefined'
        ? new window.ResizeObserver((entries) => {
            let changed = false
            for (const entry of entries) {
              const width = Math.round(entry.contentRect.width)
              if (widths.get(entry.target) !== width) {
                widths.set(entry.target, width)
                changed = true
              }
            }
            if (changed) remeasure()
          })
        : null
    observer?.observe(header)
    observer?.observe(actions)
    // Una tipografía que termina de cargar después del primer cálculo (p. ej. el peso en negrita del título) cambia el
    // ancho del texto: se vuelve a calcular cada vez que se carga una.
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined
    if (fonts?.ready) fonts.ready.then(remeasure).catch(() => undefined)
    fonts?.addEventListener?.('loadingdone', remeasure)
    return () => {
      window.removeEventListener('resize', remeasure)
      fonts?.removeEventListener?.('loadingdone', remeasure)
      observer?.disconnect()
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [title])

  // El contador sale de la misma bandeja que /notificaciones (my_notifications,
  // 0102) y se recalcula al marcar leídas, al cambiar de pantalla y al volver
  // a la pestaña, para que siempre coincida.
  useEffect(() => {
    if (!profileId) return
    let active = true
    const refresh = () => {
      fetchUnreadNotificationCount()
        .then((count) => {
          if (active) setUnreadCount(count)
        })
        .catch(() => {
          // Si falla la carga del contador, simplemente no se muestra el badge.
        })
    }
    refresh()
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, refresh)
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [profileId, pathname])

  return (
    <header className="app-header" ref={headerRef}>
      <div className="app-header-lead">
        <button type="button" className="btn btn-icon btn-ghost hamburger-button" aria-label="Abrir menú" onClick={onOpenMenu}>
          <Icon name="menu" size={18} />
        </button>
        <Link to="/panel" className="app-header-home" aria-label="Ir al inicio" title="Ir al inicio">
          <img src="/logos/logo-informatica.png" alt="" className="app-header-logo" />
        </Link>
        <span className="app-header-title" ref={titleRef}>
          {title}
        </span>
      </div>
      <div className="app-header-actions">
        <AlertIndicator />
        <GlobalSearch />
        <button
          type="button"
          className="btn btn-icon btn-ghost"
          aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
          title={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
          onClick={toggleTheme}
        >
          <Icon name={theme === 'dark' ? 'moon' : 'sun'} size={18} />
        </button>
        <button
          type="button"
          className="btn btn-icon btn-ghost"
          aria-label={unreadCount > 0 ? `Notificaciones (${unreadCount} sin leer)` : 'Notificaciones'}
          title="Notificaciones"
          onClick={() => navigate('/notificaciones')}
          style={{ position: 'relative' }}
        >
          <Icon name="bell" size={18} />
          {unreadCount > 0 && <span className="header-badge">{unreadCount > 9 ? '9+' : unreadCount}</span>}
        </button>
        {/* La foto lleva directo al perfil (Mi perfil y ajustes). */}
        <Link to="/ajustes" className="app-header-avatar-link" aria-label="Ir a mi perfil" title="Mi perfil">
          {profile?.avatar_url ? (
            <img src={profile.avatar_url} alt="" className="avatar" />
          ) : (
            <span className="avatar avatar-placeholder" aria-hidden="true">
              <Icon name="user" size={16} />
            </span>
          )}
        </Link>
      </div>
    </header>
  )
}
