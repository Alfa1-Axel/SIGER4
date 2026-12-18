// Preferencia de animaciones de este aparato. Dos cosas la apagan: el interruptor «Animaciones» (Ingreso y Mi perfil y ajustes) y la
// opción «reducir movimiento» del sistema. Cualquiera de las dos deja la interfaz completa y quieta: sin desplazamientos, escalas,
// pulsos, retardos de cierre ni pantalla del logo; los cambios de color, texto, foco y estado siguen siendo instantáneos.
//
// El interruptor se guarda en el aparato (localStorage) y se aplica antes del primer dibujo (public/theme-init.js pone data-motion="off"
// en <html>, igual que el tema), así no hay un destello con movimiento antes de que cargue la aplicación. El CSS se apaga con
// :root[data-motion='off'] (styles/motion.css), el mismo bloque que la opción del sistema.

export const MOTION_KEY = 'siger4-motion'
export const MOTION_EVENT = 'siger4-motion-change'

// true = animaciones activas (es lo normal); solo un 'off' guardado las apaga.
export function readMotionPref(): boolean {
  try {
    return window.localStorage.getItem(MOTION_KEY) !== 'off'
  } catch {
    return true
  }
}

export function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

// ¿Se puede mover algo ahora? Solo si la persona no lo apagó y el sistema no pide reducirlo.
export function motionActive(): boolean {
  return readMotionPref() && !prefersReducedMotion()
}

export function applyMotionPref(enabled: boolean) {
  if (enabled) document.documentElement.removeAttribute('data-motion')
  else document.documentElement.setAttribute('data-motion', 'off')
}

// Se llama una vez al arrancar (el atributo ya lo puso theme-init.js; esto cubre los navegadores donde ese script no corrió).
export function applyStoredMotion() {
  applyMotionPref(readMotionPref())
}

export function setMotionPref(enabled: boolean) {
  try {
    if (enabled) window.localStorage.removeItem(MOTION_KEY)
    else window.localStorage.setItem(MOTION_KEY, 'off')
  } catch {
    // sin almacenamiento (modo privado, cuota): la preferencia vale hasta cerrar la pestaña
  }
  applyMotionPref(enabled)
  window.dispatchEvent(new Event(MOTION_EVENT))
}
