import { useCallback, useEffect, useState } from 'react'

export type Theme = 'light' | 'dark'

const STORAGE_KEY = 'siger4-theme'

// El usuario elige el tema manualmente; nunca se sigue automáticamente
// prefers-color-scheme (eso oscurecía todo el sistema sin que nadie lo
// pidiera). Sin preferencia guardada, el default es siempre claro.
function readStoredTheme(): Theme {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return stored === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

// La barra de estado del teléfono toma el color del encabezado del tema vigente (token --color-header-bg): sin esto, con el tema
// oscuro quedaba una franja azul clara sobre un encabezado oscuro. Mientras la pantalla operativa de una alerta pinta la barra con
// su propio color (data-alert, ver RegionalAlertGate), el tema no la pisa: al terminar la alerta se restaura el color del tema.
function syncStatusBarColor() {
  const meta = document.querySelector('meta[name="theme-color"]')
  if (!meta || meta.hasAttribute('data-alert')) return
  const color = window.getComputedStyle(document.documentElement).getPropertyValue('--color-header-bg').trim()
  if (color) meta.setAttribute('content', color)
}

function applyTheme(theme: Theme) {
  document.documentElement.setAttribute('data-theme', theme)
  syncStatusBarColor()
}

// Se llama una vez al arrancar, antes de dibujar: el tema guardado ya está en <html> (theme-init.js) y la barra lo acompaña
// también en las pantallas sin encabezado (ingreso).
export function applyStoredTheme() {
  applyTheme(readStoredTheme())
}

export function useTheme(): { theme: Theme; toggleTheme: () => void } {
  const [theme, setTheme] = useState<Theme>(() => {
    const initial = readStoredTheme()
    applyTheme(initial)
    return initial
  })

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: Theme = prev === 'dark' ? 'light' : 'dark'
      try {
        localStorage.setItem(STORAGE_KEY, next)
      } catch {
        // Si localStorage no está disponible (modo privado, cuota), el
        // tema simplemente no persiste entre sesiones — no debe romper nada.
      }
      return next
    })
  }, [])

  return { theme, toggleTheme }
}
