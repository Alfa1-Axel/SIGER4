// Puente entre el registro del service worker (main.tsx, fuera del árbol de React) y el banner que le avisa a la persona que hay
// una versión nueva (SwUpdateBanner.tsx).
//
// Por qué existe y qué cuida:
//   - Con la aplicación instalada, el service worker guarda la versión de SIGER4 que corre en el teléfono. Una versión nueva se
//     descarga aparte y queda ESPERANDO. Mientras no se active, el teléfono sigue con el código viejo: una corrección de las
//     alertas publicada hoy no llega a quien no tocó "Actualizar ahora". Por eso (1) se le pide al navegador que revise si hay
//     versión nueva cada vez que la persona vuelve a la aplicación y (2) si la versión nueva ya estaba esperando al abrir SIGER4 y
//     todavía no se tocó nada, se activa sola en ese mismo arranque.
//   - Lo que NO se hace es activarla en cualquier momento: una recarga en medio de una tarea (al volver de WhatsApp, con un
//     formulario a medio llenar) es peor que una versión vieja. Fuera del arranque, la persona decide con el banner.
//   - Tampoco con una alerta a la vista: antes de activarla sola se espera un instante (a que llegue la primera consulta de alertas)
//     y, si hay una alerta que atender, no se recarga y queda el banner.

type UpdateListener = () => void

let updateAvailable = false
let applyUpdateFn: (() => void) | null = null
let registration: { update: () => Promise<unknown> } | null = null
let lastCheckAt = 0
let interacted = false
let autoApplyHeld = false
const listeners = new Set<UpdateListener>()

// Cuánto después de abrir la página sigue siendo "el arranque": pasado ese tiempo, nunca se recarga sola.
export const COLD_START_MS = 10_000
// Entre dos activaciones automáticas tiene que pasar al menos esto (frena cualquier bucle de recargas).
export const AUTO_APPLY_GAP_MS = 120_000
// Espera antes de activar sola, para que llegue la primera consulta de alertas y se vea si hay una a la vista.
export const AUTO_APPLY_GRACE_MS = 2_500
// Revisión de versión nueva: como máximo una por minuto aunque la persona vaya y venga.
export const UPDATE_CHECK_GAP_MS = 60_000
const AUTO_APPLY_KEY = 'siger4-sw-auto-apply'

export interface AutoApplyInput {
  // Milisegundos desde que se abrió la página (performance.now()).
  uptimeMs: number
  // La persona ya tocó o tecleó algo en esta página.
  interacted: boolean
  // Última vez (ms) que se activó una versión nueva automáticamente en este aparato; 0 si nunca.
  lastAutoApplyAt: number
  now: number
  // Hay una alerta que atender a la vista: no se recarga.
  held?: boolean
}

// ¿Corresponde activar sola la versión nueva? Solo en el arranque, sin que la persona haya empezado nada y sin haberlo hecho recién.
export function shouldAutoApplyUpdate(input: AutoApplyInput): boolean {
  if (input.interacted || input.held) return false
  if (input.uptimeMs > COLD_START_MS) return false
  if (input.lastAutoApplyAt > 0 && input.now - input.lastAutoApplyAt < AUTO_APPLY_GAP_MS) return false
  return true
}

// ¿Corresponde pedirle al navegador que revise si hay una versión nueva?
export function shouldCheckForUpdate(input: { now: number; lastCheckAt: number; visible: boolean; online: boolean }): boolean {
  if (!input.visible || !input.online) return false
  return input.lastCheckAt === 0 || input.now - input.lastCheckAt >= UPDATE_CHECK_GAP_MS
}

function readLastAutoApply(): number {
  try {
    return Number(window.sessionStorage.getItem(AUTO_APPLY_KEY) ?? 0) || 0
  } catch {
    return 0
  }
}

function markAutoApplied() {
  try {
    window.sessionStorage.setItem(AUTO_APPLY_KEY, String(Date.now()))
  } catch {
    // sin almacenamiento de sesión: igual se aplica una sola vez por carga de página
  }
}

// La puerta de alertas avisa si hay una alerta que atender a la vista (frena la activación automática).
export function holdSwAutoApply(held: boolean) {
  autoApplyHeld = held
}

export function reportSwUpdateAvailable(applyUpdate: () => void) {
  updateAvailable = true
  applyUpdateFn = applyUpdate
  const notify = () => listeners.forEach((listener) => listener())
  const mayApply = () =>
    typeof window !== 'undefined' &&
    typeof window.performance !== 'undefined' &&
    shouldAutoApplyUpdate({ uptimeMs: window.performance.now(), interacted, lastAutoApplyAt: readLastAutoApply(), now: Date.now(), held: autoApplyHeld })
  if (!mayApply()) {
    notify()
    return
  }
  // Una breve espera, y se decide de nuevo: si mientras tanto llegó una alerta, la persona tocó algo o terminó el arranque, queda el banner.
  window.setTimeout(() => {
    if (mayApply()) {
      // La marca va ANTES: si la recarga volviera a encontrar una versión esperando, no entra en bucle.
      markAutoApplied()
      applyUpdate()
    } else {
      notify()
    }
  }, AUTO_APPLY_GRACE_MS)
}

export function isSwUpdateAvailable(): boolean {
  return updateAvailable
}

export function applySwUpdate() {
  applyUpdateFn?.()
}

export function subscribeSwUpdate(listener: UpdateListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// Registro del service worker (lo entrega el registro de main.tsx): permite pedirle al navegador que revise si hay versión nueva.
export function setSwRegistration(next: { update: () => Promise<unknown> } | undefined) {
  registration = next ?? null
}

export async function checkForSwUpdate(force = false): Promise<void> {
  if (!registration) return
  const now = Date.now()
  const visible = typeof document === 'undefined' || document.visibilityState === 'visible'
  const online = typeof navigator === 'undefined' || navigator.onLine !== false
  if (!force && !shouldCheckForUpdate({ now, lastCheckAt, visible, online })) return
  lastCheckAt = now
  try {
    await registration.update()
  } catch {
    // sin red o el servidor no respondió: se vuelve a intentar la próxima vez que la persona vuelva
  }
}

// Revisa si hay versión nueva al volver a la aplicación (de segundo plano, de otra pestaña, con la red recuperada). Devuelve cómo
// dejar de escuchar.
export function watchForSwUpdates(): () => void {
  if (typeof window === 'undefined') return () => undefined
  const check = () => void checkForSwUpdate()
  const touch = () => {
    interacted = true
  }
  document.addEventListener('visibilitychange', check)
  window.addEventListener('focus', check)
  window.addEventListener('online', check)
  window.addEventListener('pageshow', check)
  window.addEventListener('pointerdown', touch, { passive: true, capture: true })
  window.addEventListener('keydown', touch, { capture: true })
  return () => {
    document.removeEventListener('visibilitychange', check)
    window.removeEventListener('focus', check)
    window.removeEventListener('online', check)
    window.removeEventListener('pageshow', check)
    window.removeEventListener('pointerdown', touch, { capture: true })
    window.removeEventListener('keydown', touch, { capture: true })
  }
}
