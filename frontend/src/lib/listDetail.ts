// Reglas del panel lateral de detalle de las listas (Cuarteles, Usuarios), puras para probarlas sin navegador.
//
// En escritorio con puntero fino (mouse o trackpad) un clic en una fila abre una vista rápida a la derecha, sin salir de la lista:
// los filtros y el desplazamiento quedan como estaban. El enlace de cada fila sigue siendo un enlace real (clic con Ctrl/Cmd/Mayús,
// clic del medio, copiar enlace y teclado con modificadores abren la ficha completa), el botón Atrás cierra el panel y la fila abierta
// viaja en la dirección (?ver=<id>), así que volver desde la ficha completa la deja abierta. En el celular no hay panel: el detalle
// es la pantalla completa de siempre y, al volver, la lista se posiciona en el elemento del que se vino.

export const SPLIT_QUERY = '(min-width: 1200px) and (hover: hover) and (pointer: fine)'
export const DETAIL_PARAM = 'ver'

const RETURN_PREFIX = 'siger4-list-return:'

export interface ClickLike {
  button: number
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
  defaultPrevented: boolean
}

// Solo el clic simple del botón principal abre el panel; cualquier modificador deja actuar al enlace.
export function isPlainPrimaryClick(event: ClickLike): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && !event.defaultPrevented
}

// El id de la dirección solo vale si es de la lista (una dirección vieja o inventada no abre nada).
export function pickSelected(ids: readonly string[], wanted: string | null): string | null {
  return wanted && ids.includes(wanted) ? wanted : null
}

export function rememberReturn(listKey: string, id: string): void {
  try {
    window.sessionStorage.setItem(RETURN_PREFIX + listKey, id)
  } catch {
    // sin almacenamiento: la lista simplemente vuelve arriba
  }
}

export function takeReturn(listKey: string): string | null {
  try {
    const id = window.sessionStorage.getItem(RETURN_PREFIX + listKey)
    if (id) window.sessionStorage.removeItem(RETURN_PREFIX + listKey)
    return id
  } catch {
    return null
  }
}
