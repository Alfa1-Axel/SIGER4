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
  // completo y se lee entero. Se mide con el título en una sola línea: si se está recortando con
  // puntos suspensivos, se apila. Corre antes de pintar, así que no hay saltos visibles.
  useLayoutEffect(() => {
    const header = headerRef.current
    const el = titleRef.current
    if (!header || !el) return
    const range = document.createRange()
    const measure = () => {
      header.classList.remove('app-header--stacked')
      // Ancho real del texto (con decimales) contra el del lugar que tiene: scrollWidth y clientWidth redondean y dejaban
      // pasar un título que se pasa por menos de un píxel, que igual se cortaba con puntos suspensivos.
      range.selectNodeContents(el)
      if (range.getBoundingClientRect().width > el.getBoundingClientRect().width + 0.1) header.classList.add('app-header--stacked')
    }
    measure()
    window.addEventListener('resize', measure)
    // El primer cálculo puede ser anterior a que termine de acomodarse el encabezado (íconos, tipografía): se repite unas
    // veces durante el primer par de segundos.
    const timers = [120, 450, 1100, 2500].map((ms) => window.setTimeout(measure, ms))
    // Una tipografía que termina de cargar después del primer cálculo (p. ej. el peso en negrita del
    // título) cambia el ancho del texto: se vuelve a medir cada vez que se carga una.
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined
    if (fonts?.ready) fonts.ready.then(measure).catch(() => undefined)
    fonts?.addEventListener?.('loadingdone', measure)
    return () => {
      window.removeEventListener('resize', measure)
      fonts?.removeEventListener?.('loadingdone', measure)
      timers.forEach((timer) => window.clearTimeout(timer))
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
