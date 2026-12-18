// Reglas del menú lateral de escritorio (components/layout/Sidebar.tsx), puras para probarlas sin navegador.
//
// Columna de íconos que se expande sobre el contenido:
//   - abre en 200 ms al entrar el puntero (mouse o trackpad: `(hover: hover) and (pointer: fine)`);
//   - al salir espera 90 ms antes de cerrar y cierra en 160 ms; si el puntero vuelve en ese lapso, el cierre se cancela;
//   - pasar de una opción a otra no cierra (el puntero sigue dentro de la columna);
//   - con el foco del teclado adentro se mantiene abierta; Escape la cierra;
//   - en pantallas táctiles se abre con un toque y se cierra al tocar afuera (no depende del hover).
// Los tiempos son los de tokens.css (--dur-menu-open, --dur-menu-close, --delay-menu-close); este es el retardo que usa el código.

export const MENU_OPEN_MS = 200
export const MENU_CLOSE_DELAY_MS = 90
export const MENU_CLOSE_MS = 160

export interface PointerLeaveInput {
  // Hay un elemento del menú con el foco del teclado (:focus-visible).
  keyboardFocusInside: boolean
}

// ¿Cerrar al terminar la espera de 90 ms después de que el puntero salió?
export function shouldCloseOnPointerLeave(input: PointerLeaveInput): boolean {
  return !input.keyboardFocusInside
}

// Destinos de la barra inferior del celular, en orden de prioridad (los que la persona puede ver). Máximo cuatro; el quinto lugar es
// «Más», que abre el menú completo.
export const BOTTOM_NAV_PRIORITY = ['/panel', '/alertas-regionales', '/departamentos', '/cuarteles', '/mapa', '/calendario', '/escuela', '/documentos'] as const
export const BOTTOM_NAV_MAX = 4

export function pickBottomNav(visiblePaths: readonly string[], departmentOnly: boolean): string[] {
  const ordered = departmentOnly
    ? ['/panel', '/departamentos', '/alertas-regionales', '/calendario', '/documentos', '/cuarteles', '/mapa', '/escuela']
    : [...BOTTOM_NAV_PRIORITY]
  return ordered.filter((path) => visiblePaths.includes(path)).slice(0, BOTTOM_NAV_MAX)
}

// «Más» queda marcada cuando la pantalla actual no es ninguna de las cuatro de la barra (para no perder la orientación).
export function moreIsActive(pathname: string, picked: readonly string[]): boolean {
  return !picked.some((path) => pathname === path || pathname.startsWith(`${path}/`) || (path === '/panel' && pathname === '/pendientes'))
}

// ¿El elemento que recibió el foco es un campo donde se escribe? Con el teclado del celular abierto la barra se oculta para no quitar
// lugar ni quedar sobre un formulario.
export function isTextEntry(tag: string, type: string | null, editable: boolean): boolean {
  if (editable) return true
  const name = tag.toLowerCase()
  if (name === 'textarea' || name === 'select') return true
  if (name !== 'input') return false
  return !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color', 'image'].includes((type ?? 'text').toLowerCase())
}
