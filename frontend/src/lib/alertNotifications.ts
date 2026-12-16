// Avisos del sistema (notificaciones push) de Alertas Regionales que quedaron en la barra de este aparato.
//
// El aviso de una alerta pide interacción y no se va solo: si la persona confirma desde la aplicación (o lo hace otro integrante del
// cuartel, o se levanta la convocatoria), el aviso viejo no debería quedar en la barra: tocarlo llevaría a una alerta que ya no
// necesita nada. Esto cierra, en este aparato, los avisos urgentes de cuarteles que ya no están pendientes.
//
// Los avisos de la Coordinación (sin respuesta, desplazándose, retorno) no se tocan: no corresponden a un cuartel de esta persona.

const CONTROL_KINDS = ['sin_respuesta', 'movilizacion', 'retorno']

interface AlertNotificationData {
  alert_station_id?: string | null
  alert_kind?: string
  require_interaction?: boolean
}

export function isStaleAlertNotification(data: AlertNotificationData | null | undefined, pendingStationIds: ReadonlySet<string>): boolean {
  if (!data || typeof data.alert_station_id !== 'string' || !data.alert_station_id) return false
  if (data.require_interaction !== true) return false
  if (typeof data.alert_kind === 'string' && CONTROL_KINDS.includes(data.alert_kind)) return false
  return !pendingStationIds.has(data.alert_station_id)
}

export async function closeStaleAlertNotifications(pendingStationIds: ReadonlySet<string>): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  try {
    const registration = await navigator.serviceWorker.getRegistration()
    if (!registration) return
    const open = await registration.getNotifications()
    for (const notification of open) {
      if (isStaleAlertNotification(notification.data as AlertNotificationData | null, pendingStationIds)) notification.close()
    }
  } catch {
    // Cerrar avisos viejos es una comodidad: nunca puede estorbar a lo que se está haciendo.
  }
}
