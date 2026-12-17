import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

// Cerrar una pantalla que se abrió encima de otra (un formulario de pantalla completa): vuelve a donde estaba la persona (el Inicio,
// la lista de convocatorias...). Si la pantalla se abrió directo (desde un aviso o un enlace) y no hay a dónde volver dentro de la
// aplicación, va a `fallback` en vez de sacar a la persona de SIGER4.
export function useCloseRoute(fallback: string): () => void {
  const navigate = useNavigate()
  const location = useLocation()
  return useCallback(() => {
    if (location.key !== 'default') navigate(-1)
    else navigate(fallback, { replace: true })
  }, [location.key, navigate, fallback])
}
