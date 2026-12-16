import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabaseClient'

// Mantiene al día una pantalla de Alertas Regionales: cambios en tiempo real de la base (Realtime) y, de respaldo, una consulta
// cada pocos segundos mientras la pantalla está a la vista. `reload` vuelve a pedir los datos; este gancho no guarda nada.
// También devuelve la hora actual (cada segundo) para los contadores de "hace X minutos".

export function useAlertLive(alertId: string | null, reload: () => void | Promise<void>, intervalMs = 8000) {
  const reloadRef = useRef(reload)
  reloadRef.current = reload

  useEffect(() => {
    if (!alertId) return
    let debounce: number | undefined
    const soon = () => {
      if (debounce) window.clearTimeout(debounce)
      debounce = window.setTimeout(() => void reloadRef.current(), 300)
    }
    const channel = supabase
      .channel(`regional-alert-${alertId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'regional_alert_stations', filter: `alert_id=eq.${alertId}` }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'regional_alerts', filter: `id=eq.${alertId}` }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'regional_alert_contacts', filter: `alert_id=eq.${alertId}` }, soon)
      .subscribe()
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') void reloadRef.current()
    }, intervalMs)
    const wake = () => {
      if (document.visibilityState === 'visible') void reloadRef.current()
    }
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', wake)
    return () => {
      if (debounce) window.clearTimeout(debounce)
      window.clearInterval(poll)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', wake)
      void supabase.removeChannel(channel)
    }
  }, [alertId, intervalMs])
}

// Hora actual que se renueva cada segundo (solo mientras `active`): para los contadores de tiempo transcurrido.
export function useNow(active = true): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const handle = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(handle)
  }, [active])
  return now
}
