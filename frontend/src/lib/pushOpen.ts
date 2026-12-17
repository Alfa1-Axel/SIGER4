// Qué hace la aplicación al tocar un aviso del sistema (notificación push). Funciones puras y sin DOM: las usan el service worker
// (src/sw.ts), el puente de la aplicación (PushNavigationBridge) y las pruebas en Node.
//
// Reglas:
//   * El destino siempre es una ruta de ESTA aplicación (mismo origen). Un aviso con un destino ajeno, mal formado o vacío cae en
//     /notificaciones: tocarlo nunca saca a la persona de SIGER4.
//   * Con la aplicación ya abierta se prefiere la ventana que la persona está mirando y se la lleva a la convocatoria SIN recargar
//     (el aviso pedido al router de la aplicación); solo si la ventana no responde se recurre a recargar esa ventana o a abrir otra.
//   * Con la aplicación cerrada se abre una ventana nueva directamente en la convocatoria (nunca en el Inicio).

/* global MessageChannel */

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

// Una ventana de la aplicación tal como la ve el service worker (WindowClient).
export interface OpenableWindow extends WindowLike {
  focus: () => Promise<unknown>
  navigate: (url: string) => Promise<unknown>
  postMessage: (message: unknown, transfer: unknown[]) => void
}

export interface OpenDeps {
  origin: string
  matchWindows: () => Promise<readonly OpenableWindow[]>
  openWindow: (url: string) => Promise<unknown>
  // Cuánto se espera a que la aplicación abierta confirme que navegó antes de recargar su ventana.
  ackTimeoutMs?: number
}

// Le pide a una ventana abierta que navegue a `path` con su propio router (sin recargar) y espera su respuesta. Si la ventana corre
// una versión que no lo entiende, o no responde, devuelve false y se recurre a otro camino.
export function askWindowToOpen(client: OpenableWindow, path: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (ok: boolean) => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      resolve(ok)
    }
    timer = setTimeout(() => finish(false), timeoutMs)
    try {
      const channel = new MessageChannel()
      channel.port1.onmessage = () => finish(true)
      client.postMessage({ type: OPEN_URL_MESSAGE, url: path }, [channel.port2])
    } catch {
      finish(false)
    }
  })
}

// Tocar el aviso lleva SIEMPRE a su destino (la convocatoria), nunca al Inicio ni a donde estuviera la ventana:
//   1) si la aplicación está abierta: se enfoca la ventana que la persona está mirando y se la lleva por el router (sin recargar);
//      si no responde, se recarga esa ventana en el destino;
//   2) si está cerrada, o la ventana no se puede usar: se abre una ventana nueva directamente en el destino.
// Cada paso va protegido: el navegador puede negar focus() o navigate() según la plataforma y eso no debe impedir que el aviso abra
// algo. Devuelve cómo terminó (para las pruebas): 'posted' | 'navigated' | 'opened' | 'none'.
export async function openNotificationTarget(rawUrl: unknown, deps: OpenDeps): Promise<'posted' | 'navigated' | 'opened' | 'none'> {
  const path = resolveOpenPath(rawUrl, deps.origin)
  let windows: readonly OpenableWindow[] = []
  try {
    windows = await deps.matchWindows()
  } catch {
    // sin lista de ventanas: se abre una nueva
  }
  const client = pickWindow(windows, deps.origin)
  if (client) {
    try {
      await client.focus()
    } catch {
      // algunas plataformas no dejan enfocar desde acá
    }
    if (await askWindowToOpen(client, path, deps.ackTimeoutMs ?? 1200)) return 'posted'
    try {
      await client.navigate(path)
      return 'navigated'
    } catch {
      // ventana sin control de este service worker: se abre una nueva
    }
  }
  try {
    await deps.openWindow(path)
    return 'opened'
  } catch {
    // sin permiso para abrir ventanas: el sistema ya trajo la aplicación al frente si pudo
    return 'none'
  }
}
