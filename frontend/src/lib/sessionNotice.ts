// Aviso de una sola vez entre pantallas: al cerrar sesión se deja una marca y el ingreso la lee (y la borra) para confirmar a la
// persona que la sesión se cerró. Vive en sessionStorage: no sobrevive al cierre de la pestaña ni se comparte entre pestañas.

export const SIGNED_OUT_FLAG = 'siger4-signed-out'

export function consumeSignedOutFlag(): boolean {
  try {
    const set = sessionStorage.getItem(SIGNED_OUT_FLAG) === '1'
    if (set) sessionStorage.removeItem(SIGNED_OUT_FLAG)
    return set
  } catch {
    return false
  }
}
