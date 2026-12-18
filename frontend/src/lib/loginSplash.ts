// Pantalla del logo después de un ingreso NUEVO (correo y contraseña, o passkey). Solo en memoria: recargar la página o restaurar una
// sesión guardada nunca la dispara, porque la marca vive en el módulo y no en el almacenamiento.
//
// Reglas (probadas en tests/backend/release/alerts-app-check.mjs):
//   - se muestra una sola vez por ingreso nuevo;
//   - se omite si la persona entró desde una notificación o desde el enlace de otra pantalla (ya iba a algún lado);
//   - se omite si hay una alerta que atender (la alerta va primero, sin nada delante);
//   - se omite con las animaciones apagadas o con «reducir movimiento» en el sistema.

let pending = false
const listeners = new Set<() => void>()

export interface SplashDecision {
  pending: boolean
  hasPriorityAlert: boolean
  motionOn: boolean
}

export function shouldShowSplash(input: SplashDecision): boolean {
  return input.pending && !input.hasPriorityAlert && input.motionOn
}

// Lo llama el ingreso al autenticar bien. `cameFromElsewhere`: venía de una notificación o de otra pantalla.
export function requestLoginSplash(cameFromElsewhere: boolean) {
  pending = !cameFromElsewhere
  listeners.forEach((listener) => listener())
}

export function isLoginSplashPending(): boolean {
  return pending
}

export function clearLoginSplash() {
  if (!pending) return
  pending = false
  listeners.forEach((listener) => listener())
}

export function subscribeLoginSplash(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
