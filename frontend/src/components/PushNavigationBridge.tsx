import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { OPEN_URL_MESSAGE, resolveOpenPath } from '../lib/pushOpen'

// Cuando la persona toca un aviso del sistema con la aplicación ya abierta, el service worker no recarga la ventana: le pide a
// la aplicación que navegue a la convocatoria con su propio router (sin perder lo que haya a medio escribir en otra pantalla).
// Responde por el canal que viene con el mensaje para que el service worker sepa que se atendió; si no hay respuesta (esta
// versión de la aplicación todavía no lo entiende), el service worker recarga la ventana en el destino.

export function PushNavigationBridge() {
  const navigate = useNavigate()

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
    const onMessage = (event: { data?: unknown; ports?: ReadonlyArray<{ postMessage: (message: unknown) => void }> }) => {
      const data = event.data as { type?: string; url?: string } | null
      if (!data || data.type !== OPEN_URL_MESSAGE) return
      const path = resolveOpenPath(data.url, window.location.origin)
      navigate(path)
      try {
        event.ports?.[0]?.postMessage({ ok: true })
      } catch {
        // sin canal de respuesta: el service worker recurre a recargar
      }
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [navigate])

  return null
}
