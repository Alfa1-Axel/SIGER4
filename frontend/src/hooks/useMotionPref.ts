import { useSyncExternalStore } from 'react'
import { MOTION_EVENT, MOTION_KEY, prefersReducedMotion, readMotionPref, setMotionPref } from '../lib/motionPref'

function subscribe(listener: () => void): () => void {
  const onStorage = (event: { key: string | null }) => {
    if (event.key === MOTION_KEY || event.key === null) listener()
  }
  window.addEventListener(MOTION_EVENT, listener)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(MOTION_EVENT, listener)
    window.removeEventListener('storage', onStorage)
  }
}

// Estado del interruptor «Animaciones»: `enabled` es lo que la persona eligió; `systemReduced` indica que el sistema pide reducir
// el movimiento (en ese caso no se mueve nada aunque el interruptor esté encendido).
export function useMotionPref(): { enabled: boolean; systemReduced: boolean; setEnabled: (next: boolean) => void } {
  const enabled = useSyncExternalStore(subscribe, readMotionPref, () => true)
  const systemReduced = useSyncExternalStore(
    (listener) => {
      const query = window.matchMedia('(prefers-reduced-motion: reduce)')
      query.addEventListener('change', listener)
      return () => query.removeEventListener('change', listener)
    },
    prefersReducedMotion,
    () => false,
  )
  return { enabled, systemReduced, setEnabled: setMotionPref }
}
