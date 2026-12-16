// Qué hace la aplicación al tocar un aviso del sistema (notificación push). Funciones puras y sin DOM: las usan el service worker
// (src/sw.ts), el puente de la aplicación (PushNavigationBridge) y las pruebas en Node.
//
// Reglas:
//   * El destino siempre es una ruta de ESTA aplicación (mismo origen). Un aviso con un destino ajeno, mal formado o vacío cae en
//     /notificaciones: tocarlo nunca saca a la persona de SIGER4.
//   * Con la aplicación ya abierta se prefiere la ventana que la persona está mirando y se la lleva a la convocatoria SIN recargar
//     (el aviso pedido al router de la aplicación); solo si la ventana no responde se recurre a recargar esa ventana o a abrir otra.
//   * Con la aplicación cerrada se abre una ventana nueva directamente en la convocatoria (nunca en el Inicio).

export const OPEN_URL_MESSAGE = 'siger-open-url'
export const DEFAULT_OPEN_PATH = '/notificaciones'

// Ruta interna segura ("/alertas-regionales/<id>?cuartel=<id>") o null si el destino es vacío, ajeno o mal formado. También la usa
// el ingreso para volver a donde la persona iba antes de que se le pidiera la contraseña.
export function internalPath(raw: unknown, origin: string): string | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  if (!text || text.length > 500) return null
  // "//host" y "/\host" los trata el navegador como direcciones de otro sitio.
  if (/^[/\\]{2}/.test(text)) return null
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) < 32) return null
  try {
    const url = new URL(text, origin)
    if (url.origin !== new URL(origin).origin) return null
    if (url.pathname === '/login') return null
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return null
  }
}

// Devuelve una ruta interna segura o la ruta por defecto.
export function resolveOpenPath(raw: unknown, origin: string): string {
  return internalPath(raw, origin) ?? DEFAULT_OPEN_PATH
}

export interface WindowLike {
  focused?: boolean
  visibilityState?: string
  url?: string
}

// De las ventanas de la aplicación que hay abiertas, a cuál llevar a la persona: la que tiene el foco, si no la que está a la
// vista, si no la primera. `null` si no hay ninguna (hay que abrir una nueva).
export function pickWindow<T extends WindowLike>(windows: readonly T[], origin: string): T | null {
  const own = windows.filter((w) => {
    if (typeof w.url !== 'string') return true
    try {
      return new URL(w.url).origin === new URL(origin).origin
    } catch {
      return false
    }
  })
  return own.find((w) => w.focused) ?? own.find((w) => w.visibilityState === 'visible') ?? own[0] ?? null
}
