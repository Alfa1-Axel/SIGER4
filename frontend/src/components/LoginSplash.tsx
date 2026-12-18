import { useEffect, useState, useSyncExternalStore } from 'react'
import { useAuth } from '../hooks/useAuth'
import { useRegionalAlerts } from '../hooks/useRegionalAlerts'
import { clearLoginSplash, isLoginSplashPending, shouldShowSplash, subscribeLoginSplash } from '../lib/loginSplash'
import { motionActive } from '../lib/motionPref'

// Logo institucional después de un ingreso nuevo: se amplía y se desvanece en 480 ms sobre el panel que ya está montado (no hay
// recarga ni espera: el panel carga por debajo). No recibe toques (pointer-events: none), así que nada espera a que termine. Ver
// lib/loginSplash.ts para cuándo se omite.
const SPLASH_MS = 480

export function LoginSplash() {
  const { session } = useAuth()
  const { attention } = useRegionalAlerts()
  const pending = useSyncExternalStore(subscribeLoginSplash, isLoginSplashPending, () => false)
  const [shown, setShown] = useState(false)
  const hasPriorityAlert = attention.length > 0

  useEffect(() => {
    if (!pending || !session) return
    if (shouldShowSplash({ pending, hasPriorityAlert, motionOn: motionActive() })) setShown(true)
    clearLoginSplash()
  }, [pending, session, hasPriorityAlert])

  // Nada urgente espera a una animación: si mientras se ve el logo llega una alerta que hay que atender, se retira de inmediato.
  useEffect(() => {
    if (shown && hasPriorityAlert) setShown(false)
  }, [shown, hasPriorityAlert])

  useEffect(() => {
    if (!shown) return
    const handle = window.setTimeout(() => setShown(false), SPLASH_MS + 40)
    return () => window.clearTimeout(handle)
  }, [shown])

  if (!shown) return null
  return (
    <div className="login-splash" aria-hidden="true" data-testid="login-splash">
      <img src="/logos/logo-escuela.png" alt="" />
    </div>
  )
}
