import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAuth } from '../../hooks/useAuth'
import { NO_CONTROL, RegionalAlertsContext } from '../../hooks/regionalAlertsContext'
import type { ControlSummary, OpenAlertSummary, RegionalAlertsContextValue } from '../../hooks/regionalAlertsContext'
import { NO_ALERT_ACCESS, fetchAlertAccess, fetchAlerts, fetchMyActiveAlerts } from '../../lib/api/regionalAlerts'
import type { ActiveAlertItem, AlertListItem, AlertSummaryCounts, RegionalAlertAccess } from '../../lib/api/regionalAlerts'
import { postgrestCode } from '../../lib/api/errors'
import { closeStaleAlertNotifications } from '../../lib/alertNotifications'

// Estado de Alertas Regionales para toda la aplicación: qué puede hacer la persona (para el menú) y qué alertas tiene que
// atender ahora (para el aviso a pantalla completa, el indicador del encabezado y el bloque del Inicio).
//
// Cómo se entera de algo nuevo, de más rápido a más lento: el aviso push del servicio (que además despierta la aplicación y le
// avisa a esta pantalla), los cambios en tiempo real de la base (Realtime) y, como respaldo, una consulta cada pocos
// segundos mientras la pantalla está a la vista. Ninguna de las tres reemplaza a las demás: si una falla, siguen las otras.
// Nada de esto depende de que la Coordinación tenga la aplicación abierta.

function openLevel(counts: AlertSummaryCounts): OpenAlertSummary['level'] {
  if (counts.roja > 0) return 'roja'
  if (counts.amarilla > 0) return 'amarilla'
  return 'levantada'
}

// Más urgente primero: una convocatoria real antes que un simulacro, y dentro de cada tipo la roja antes que la amarilla; a igual
// urgencia, la más reciente.
const LEVEL_RANK = { roja: 0, amarilla: 1, levantada: 2 } as const

function summarize(list: AlertListItem[]): ControlSummary {
  const open = list.filter((item) => item.status === 'activa' || item.status === 'movilizacion_parcial' || item.status === 'rojas_levantadas' || item.status === 'amarillas_levantadas')
  const alerts: OpenAlertSummary[] = open
    .filter((item): item is AlertListItem & { counts: AlertSummaryCounts } => item.counts !== null)
    .map((item) => ({ id: item.id, code: item.code, kind: item.kind, description: item.description, issued_at: item.issued_at, level: openLevel(item.counts), counts: item.counts }))
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'real' ? -1 : 1) || LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || (b.issued_at ?? '').localeCompare(a.issued_at ?? ''))
  return {
    open: open.length,
    noResponse: open.reduce((sum, item) => sum + (item.counts?.sin_respuesta ?? 0), 0),
    contactPending: open.reduce((sum, item) => sum + (item.counts?.contactos_pendientes ?? 0), 0),
    singleId: open.length === 1 ? open[0].id : null,
    alerts,
  }
}

const FAST_POLL_MS = 8_000
const IDLE_POLL_MS = 45_000
// El permiso (menú) cambia rara vez: se vuelve a preguntar cada tantas consultas, o apenas cambia lo activo.
const ACCESS_EVERY = 6

function needsAttention(item: ActiveAlertItem): boolean {
  return item.needs_confirmation || item.needs_return
}

export function RegionalAlertsProvider({ children }: { children: ReactNode }) {
  const { profile } = useAuth()
  const profileId = profile?.id ?? null
  const [access, setAccess] = useState<RegionalAlertAccess>(NO_ALERT_ACCESS)
  const [active, setActive] = useState<ActiveAlertItem[]>([])
  const [control, setControl] = useState<ControlSummary>(NO_CONTROL)
  const [loaded, setLoaded] = useState(false)
  const [available, setAvailable] = useState(true)
  const [version, setVersion] = useState(0)

  const inFlight = useRef(false)
  const again = useRef(false)
  const counter = useRef(0)
  const lastSignature = useRef('')
  const availableRef = useRef(true)
  availableRef.current = available
  const canControlRef = useRef(false)
  canControlRef.current = access.can_control

  const refresh = useCallback(async () => {
    if (!profileId || !availableRef.current) return
    if (inFlight.current) {
      // Llegó un cambio mientras se consultaba: se repite una vez al terminar, así no se pierde.
      again.current = true
      return
    }
    inFlight.current = true
    try {
      const askAccess = counter.current % ACCESS_EVERY === 0
      counter.current += 1
      const [items, nextAccess] = await Promise.all([fetchMyActiveAlerts(), askAccess ? fetchAlertAccess() : Promise.resolve(null)])
      // Quien opera convocatorias ve en cualquier pantalla si hay alguna abierta o sin respuesta.
      if (canControlRef.current || nextAccess?.can_control) {
        const [real, drills] = await Promise.all([fetchAlerts('real', false, 30), fetchAlerts('simulacro', false, 30)])
        setControl(summarize([...real, ...drills]))
      } else {
        setControl(NO_CONTROL)
      }
      const signature = items.map((i) => `${i.alert_station_id}:${i.state}:${i.level}:${i.lifted_at ?? ''}:${i.sheet_status}`).join('|')
      setActive(items)
      // Un aviso del sistema que pide confirmar no debe quedar en la barra del teléfono cuando ya no hay nada que confirmar (lo
      // confirmó otra persona del cuartel, se levantó la convocatoria). Solo con una consulta que salió bien: sin red no se sabe.
      void closeStaleAlertNotifications(new Set(items.filter(needsAttention).map((item) => item.alert_station_id)))
      if (signature !== lastSignature.current) {
        lastSignature.current = signature
        setVersion((v) => v + 1)
        // Cambió lo activo: puede haber cambiado también quién ve el módulo (alguien pasó a ser receptor).
        if (!askAccess) void fetchAlertAccess().then(setAccess).catch(() => undefined)
      }
      if (nextAccess) setAccess(nextAccess)
      setLoaded(true)
    } catch (err) {
      const code = postgrestCode(err)
      // La base todavía no tiene el módulo: no se insiste.
      if (code === 'PGRST202' || code === '42883') setAvailable(false)
      setLoaded(true)
    } finally {
      inFlight.current = false
      if (again.current) {
        again.current = false
        void refresh()
      }
    }
  }, [profileId])

  // Al ingresar y al cambiar de persona, se parte de cero.
  useEffect(() => {
    setAccess(NO_ALERT_ACCESS)
    setActive([])
    setControl(NO_CONTROL)
    setLoaded(false)
    setAvailable(true)
    counter.current = 0
    lastSignature.current = ''
  }, [profileId])

  const hasAttention = active.some(needsAttention) || control.noResponse > 0 || control.contactPending > 0

  // Consulta periódica mientras la pantalla está a la vista: rápida si hay algo que atender, tranquila si no.
  useEffect(() => {
    if (!profileId || !available) return
    let stopped = false
    let handle: number | undefined
    const schedule = () => {
      if (stopped) return
      handle = window.setTimeout(async () => {
        if (document.visibilityState === 'visible') await refresh()
        schedule()
      }, hasAttention ? FAST_POLL_MS : IDLE_POLL_MS)
    }
    void refresh()
    schedule()
    const wake = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('focus', wake)
    window.addEventListener('online', wake)
    return () => {
      stopped = true
      if (handle) window.clearTimeout(handle)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('focus', wake)
      window.removeEventListener('online', wake)
    }
  }, [profileId, available, hasAttention, refresh])

  // Tiempo real: cualquier cambio en convocatorias, cuarteles convocados o receptores que la RLS le deje ver a esta persona.
  useEffect(() => {
    if (!profileId || !available) return
    let debounce: number | undefined
    const soon = () => {
      if (debounce) window.clearTimeout(debounce)
      debounce = window.setTimeout(() => void refresh(), 250)
    }
    const channel = supabase
      .channel(`regional-alerts-${profileId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'regional_alert_stations' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'regional_alerts' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'regional_alert_receivers' }, soon)
      .subscribe()
    return () => {
      if (debounce) window.clearTimeout(debounce)
      void supabase.removeChannel(channel)
    }
  }, [profileId, available, refresh])

  // Un aviso push llegó con la aplicación abierta: el service worker avisa y se consulta enseguida.
  useEffect(() => {
    if (!profileId || !available || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
    const onMessage = (event: { data?: { type?: string } }) => {
      if (event.data?.type === 'regional-alert-push') void refresh()
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [profileId, available, refresh])

  const value = useMemo<RegionalAlertsContextValue>(
    () => ({ access, control, active, attention: active.filter(needsAttention), loaded, available, version, refresh }),
    [access, control, active, loaded, available, version, refresh],
  )

  return <RegionalAlertsContext.Provider value={value}>{children}</RegionalAlertsContext.Provider>
}
