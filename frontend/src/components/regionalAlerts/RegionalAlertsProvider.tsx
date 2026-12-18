import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAuth } from '../../hooks/useAuth'
import { NO_CONTROL, RegionalAlertsContext } from '../../hooks/regionalAlertsContext'
import type { ConnectionState, ControlSummary, OpenAlertSummary, RealtimeState, RefreshReason, RegionalAlertsContextValue } from '../../hooks/regionalAlertsContext'
import { AlertRequestTimeout, NO_ALERT_ACCESS, fetchAlertAccess, fetchAlerts, fetchMyActiveAlerts } from '../../lib/api/regionalAlerts'
import type { ActiveAlertItem, AlertListItem, AlertSummaryCounts, RegionalAlertAccess } from '../../lib/api/regionalAlerts'
import { postgrestCode } from '../../lib/api/errors'
import { closeStaleAlertNotifications } from '../../lib/alertNotifications'
import { OPEN_URL_MESSAGE } from '../../lib/pushOpen'
import { diag } from '../../lib/alertDiagnostics'

// Estado de Alertas Regionales para toda la aplicación: qué puede hacer la persona (para el menú) y qué alertas tiene que
// atender ahora (para la puerta de alertas, el indicador del encabezado y el bloque del Inicio).
//
// Cómo se entera de algo nuevo, de más rápido a más lento: el aviso push del servicio (que además despierta la aplicación y le
// avisa a esta pantalla), los cambios en tiempo real de la base (Realtime) y, de respaldo, una consulta cada pocos segundos
// mientras la pantalla está a la vista. Ninguna de las tres reemplaza a las demás: si una falla, siguen las otras.
// Además se consulta de inmediato al abrir, al iniciar sesión, al recuperar la sesión, al volver de segundo plano (visibilidad,
// foco, página restaurada), al recuperar la conexión y al tocar un aviso del sistema.
// Nada de esto depende de que la Coordinación tenga la aplicación abierta.
//
// Tres cuidados que antes faltaban (y que en un celular marcan la diferencia):
//   - Una consulta colgada (la conexión se cortó mientras la aplicación estaba en segundo plano) no bloquea a las demás: si la que
//     está en curso lleva demasiado, se lanza otra y vale la más nueva.
//   - Si el tiempo real se cae (el celular suspende la conexión), se vuelve a suscribir solo, con espera creciente, y mientras
//     tanto la consulta de respaldo pasa a ser más seguida.
//   - Un aviso push trae el identificador de la alerta: si la consulta todavía no la trae (el servidor termina de guardarla, la red
//     tarda), se reintenta unos segundos en vez de esperar a la consulta siguiente.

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

// Con algo que atender se consulta seguido; sin nada y con el tiempo real andando, es solo una red de seguridad; con el tiempo
// real caído, la consulta es la única vía y se acorta.
const FAST_POLL_MS = 8_000
const SAFETY_POLL_MS = 30_000
const DEGRADED_POLL_MS = 12_000
// Una consulta normal tarda décimas de segundo. Pasado este tiempo se la da por colgada y no se espera más (con un aviso del
// sistema o al volver a la aplicación, antes).
const STALE_REQUEST_MS = 6_000
const STALE_URGENT_MS = 2_500
// Reintentos cuando un push anuncia una alerta que la consulta todavía no trae.
const PUSH_RETRY_MS = [1_500, 4_000, 9_000]
// Espera entre re-suscripciones del tiempo real: crece y se detiene en el tope.
const REALTIME_BACKOFF_MS = [2_000, 5_000, 10_000, 20_000, 30_000]
// El permiso (menú) cambia rara vez: se vuelve a preguntar cada tantas consultas, o apenas cambia lo activo.
const ACCESS_EVERY = 6
// Si la base dice que el módulo no existe (migraciones sin aplicar, o el servidor recargando su esquema un instante), no se insiste a
// cada rato pero tampoco se abandona: se vuelve a probar de a poco y enseguida al volver a la aplicación. Antes un solo aviso así,
// aunque fuera pasajero, dejaba la pantalla de alerta apagada hasta cerrar y abrir SIGER4.
const UNAVAILABLE_POLL_MS = 60_000
const UNAVAILABLE_URGENT_GAP_MS = 5_000

const URGENT: ReadonlySet<RefreshReason> = new Set(['sw-push', 'sw-open', 'visible', 'focus', 'pageshow', 'resume', 'online', 'session'])

function needsAttention(item: ActiveAlertItem): boolean {
  return item.needs_confirmation || item.needs_return
}

interface PushMessage {
  type?: string
  alert_id?: string | null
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
  const [lastUpdateAt, setLastUpdateAt] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false))
  const [realtime, setRealtime] = useState<RealtimeState>('connecting')
  const [realtimeEpoch, setRealtimeEpoch] = useState(0)

  // La consulta en curso (identificador y cuándo empezó), la última aplicada y si llegó otro pedido mientras tanto.
  const inFlight = useRef<{ id: number; startedAt: number } | null>(null)
  // Vigilante de la consulta en curso: si un pedido llegó mientras otra consulta reciente seguía en curso, vuelve a mirar cuando esa
  // consulta pase a considerarse colgada (si para entonces no terminó, se lanza otra).
  const watchdog = useRef<number | null>(null)
  const sequence = useRef(0)
  const applied = useRef(0)
  const again = useRef(false)
  const counter = useRef(0)
  const lastUnavailableTry = useRef(0)
  const lastSignature = useRef('')
  const availableRef = useRef(true)
  availableRef.current = available
  const canControlRef = useRef(false)
  canControlRef.current = access.can_control
  const activeRef = useRef<ActiveAlertItem[]>([])
  activeRef.current = active

  const refresh = useCallback(
    async (reason: RefreshReason = 'manual') => {
      if (!profileId) return
      if (!availableRef.current) {
        const gap = URGENT.has(reason) ? UNAVAILABLE_URGENT_GAP_MS : UNAVAILABLE_POLL_MS
        if (Date.now() - lastUnavailableTry.current < gap) return
        lastUnavailableTry.current = Date.now()
      }
      const running = inFlight.current
      if (running) {
        // Si la consulta en curso es reciente, se repite una vez al terminar (así no se pierde el cambio). Si lleva demasiado (conexión
        // colgada), no se espera: se lanza otra y vale la más nueva.
        const limit = URGENT.has(reason) ? STALE_URGENT_MS : STALE_REQUEST_MS
        const age = Date.now() - running.startedAt
        if (age < limit) {
          again.current = true
          if (watchdog.current === null) {
            watchdog.current = window.setTimeout(() => {
              watchdog.current = null
              if (inFlight.current?.id === running.id) void refreshRef.current(reason)
            }, limit - age + 25)
          }
          return
        }
      }
      sequence.current += 1
      const id = sequence.current
      const startedAt = Date.now()
      inFlight.current = { id, startedAt }
      diag.queryStarted()
      try {
        const askAccess = counter.current % ACCESS_EVERY === 0
        counter.current += 1
        const [items, nextAccess] = await Promise.all([fetchMyActiveAlerts(), askAccess ? fetchAlertAccess() : Promise.resolve(null)])
        // Quien opera convocatorias ve en cualquier pantalla si hay alguna abierta o sin respuesta.
        let nextControl: ControlSummary = NO_CONTROL
        if (canControlRef.current || nextAccess?.can_control) {
          const [real, drills] = await Promise.all([fetchAlerts('real', false, 30), fetchAlerts('simulacro', false, 30)])
          nextControl = summarize([...real, ...drills])
        }
        // Una consulta más nueva ya se aplicó mientras ésta volvía: sus datos son más viejos, se descartan.
        if (id < applied.current) {
          diag.querySuperseded()
          return
        }
        applied.current = id
        diag.querySucceeded({ reason, ms: Date.now() - startedAt, pending: items.filter(needsAttention).length })
        if (!availableRef.current) setAvailable(true)
        const signature = items.map((i) => `${i.alert_station_id}:${i.state}:${i.level}:${i.lifted_at ?? ''}:${i.sheet_status}`).join('|')
        setControl(nextControl)
        setActive(items)
        setFailed(false)
        setLastUpdateAt(Date.now())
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
        diag.queryFailed(err, err instanceof AlertRequestTimeout)
        // La base dice que el módulo no existe: se espera más entre consultas, pero se sigue probando (ver UNAVAILABLE_POLL_MS).
        if (code === 'PGRST202' || code === '42883') {
          lastUnavailableTry.current = Date.now()
          setAvailable(false)
        }
        // Una consulta vieja que falla no pisa el estado de una más nueva que salió bien.
        if (id >= applied.current) setFailed(true)
        setLoaded(true)
      } finally {
        if (inFlight.current?.id === id) {
          inFlight.current = null
          if (watchdog.current !== null) {
            window.clearTimeout(watchdog.current)
            watchdog.current = null
          }
          if (again.current) {
            again.current = false
            void refresh('retry')
          }
        }
      }
    },
    [profileId],
  )
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh

  // Al ingresar y al cambiar de persona, se parte de cero.
  useEffect(() => {
    setAccess(NO_ALERT_ACCESS)
    setActive([])
    setControl(NO_CONTROL)
    setLoaded(false)
    setAvailable(true)
    setLastUpdateAt(null)
    setFailed(false)
    counter.current = 0
    lastSignature.current = ''
    inFlight.current = null
    again.current = false
    if (watchdog.current !== null) {
      window.clearTimeout(watchdog.current)
      watchdog.current = null
    }
  }, [profileId])

  // Conexión del aparato.
  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])

  const hasAttention = active.some(needsAttention) || control.noResponse > 0 || control.contactPending > 0
  const realtimeOk = realtime === 'ok'

  // Consulta periódica mientras la pantalla está a la vista: rápida si hay algo que atender, de seguridad si el tiempo real anda,
  // más seguida si el tiempo real está caído.
  useEffect(() => {
    if (!profileId) return
    let stopped = false
    let handle: number | undefined
    const every = !available ? UNAVAILABLE_POLL_MS : hasAttention ? FAST_POLL_MS : realtimeOk ? SAFETY_POLL_MS : DEGRADED_POLL_MS
    const schedule = () => {
      if (stopped) return
      handle = window.setTimeout(async () => {
        if (document.visibilityState === 'visible') await refreshRef.current('poll')
        schedule()
      }, every)
    }
    void refreshRef.current('mount')
    schedule()
    return () => {
      stopped = true
      if (handle) window.clearTimeout(handle)
    }
  }, [profileId, available, hasAttention, realtimeOk])

  // Volver a la aplicación (de segundo plano, de otra pestaña, de una página restaurada) o recuperar la red: se consulta ya.
  useEffect(() => {
    if (!profileId) return
    const wake = (reason: RefreshReason) => () => {
      if (document.visibilityState === 'visible') void refreshRef.current(reason)
    }
    const onVisible = wake('visible')
    const onFocus = wake('focus')
    const onPageShow = wake('pageshow')
    const onResume = wake('resume')
    const onOnline = wake('online')
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onFocus)
    window.addEventListener('pageshow', onPageShow)
    document.addEventListener('resume', onResume)
    window.addEventListener('online', onOnline)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('pageshow', onPageShow)
      document.removeEventListener('resume', onResume)
      window.removeEventListener('online', onOnline)
    }
  }, [profileId])

  // Sesión recuperada o renovada (al volver de segundo plano la sesión se vuelve a validar): se consulta con la sesión nueva.
  useEffect(() => {
    if (!profileId) return
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event !== 'SIGNED_IN' && event !== 'TOKEN_REFRESHED') return
      // Dentro de este callback no se hacen pedidos a Supabase: se difiere.
      window.setTimeout(() => void refreshRef.current('session'), 0)
    })
    return () => data.subscription.unsubscribe()
  }, [profileId])

  // Tiempo real: cualquier cambio en convocatorias, cuarteles convocados o receptores que la RLS le deje ver a esta persona. Si se
  // cae, se vuelve a suscribir con espera creciente; al reconectar se consulta, porque lo ocurrido mientras tanto no se reenvía.
  const failures = useRef(0)
  useEffect(() => {
    if (!profileId || !available) return
    let disposed = false
    let debounce: number | undefined
    let retry: number | undefined
    const soon = () => {
      if (debounce) window.clearTimeout(debounce)
      debounce = window.setTimeout(() => void refreshRef.current('realtime'), 250)
    }
    setRealtime('connecting')
    const channel = supabase
      .channel(`regional-alerts-${profileId}-${realtimeEpoch}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'regional_alert_stations' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'regional_alerts' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'regional_alert_receivers' }, soon)
      .subscribe((status) => {
        if (disposed) return
        if (status === 'SUBSCRIBED') {
          failures.current = 0
          setRealtime('ok')
          void refreshRef.current('realtime')
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setRealtime('down')
          if (retry === undefined) {
            const wait = REALTIME_BACKOFF_MS[Math.min(failures.current, REALTIME_BACKOFF_MS.length - 1)]
            failures.current += 1
            retry = window.setTimeout(() => {
              retry = undefined
              if (!disposed) setRealtimeEpoch((n) => n + 1)
            }, wait)
          }
        }
      })
    return () => {
      disposed = true
      if (debounce) window.clearTimeout(debounce)
      if (retry !== undefined) window.clearTimeout(retry)
      void supabase.removeChannel(channel)
    }
  }, [profileId, available, realtimeEpoch])

  // Mensajes del service worker: llegó un aviso push (la aplicación está abierta) o la persona tocó un aviso del sistema. Se
  // consulta enseguida y, si el aviso anuncia una alerta que la consulta aún no trae, se reintenta unos segundos.
  useEffect(() => {
    if (!profileId || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
    const timers = new Set<number>()
    const expect = (alertId: string | null | undefined) => {
      if (!alertId) return
      for (const wait of PUSH_RETRY_MS) {
        const handle = window.setTimeout(() => {
          timers.delete(handle)
          if (!activeRef.current.some((item) => item.alert_id === alertId)) void refreshRef.current('retry')
        }, wait)
        timers.add(handle)
      }
    }
    const onMessage = (event: { data?: PushMessage | null }) => {
      const data = event.data
      if (!data) return
      if (data.type === 'regional-alert-push' || data.type === 'regional-alert-open' || data.type === OPEN_URL_MESSAGE) diag.swMessage(data.type)
      if (data.type === 'regional-alert-push') {
        void refreshRef.current('sw-push')
        expect(data.alert_id)
      } else if (data.type === 'regional-alert-open' || data.type === OPEN_URL_MESSAGE) {
        void refreshRef.current('sw-open')
      }
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => {
      navigator.serviceWorker.removeEventListener('message', onMessage)
      timers.forEach((handle) => window.clearTimeout(handle))
    }
  }, [profileId])

  const connection: ConnectionState = !online ? 'offline' : failed ? 'degraded' : 'ok'
  const value = useMemo<RegionalAlertsContextValue>(
    () => ({ access, control, active, attention: active.filter(needsAttention), loaded, available, version, lastUpdateAt, connection, realtime, refresh }),
    [access, control, active, loaded, available, version, lastUpdateAt, connection, realtime, refresh],
  )

  return <RegionalAlertsContext.Provider value={value}>{children}</RegionalAlertsContext.Provider>
}
