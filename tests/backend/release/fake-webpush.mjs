// web-push falso para correr la Edge Function dispatch-regional-alerts REAL en Node: no sale a ninguna red. Anota cada envío y
// responde según `behavior` (por dirección de suscripción), para probar los resultados de éxito, vencida (404/410) y fallo.
export const sent = [] // { endpoint, payload (objeto), options }
export const state = { vapid: null, behavior: {} } // behavior[endpoint] = { statusCode, message } | undefined (éxito)

export function reset() {
  sent.length = 0
  state.vapid = null
  state.behavior = {}
}

export default {
  setVapidDetails: (subject, publicKey, privateKey) => {
    state.vapid = { subject, hasPublic: Boolean(publicKey), hasPrivate: Boolean(privateKey) }
  },
  sendNotification: async (subscription, payload, options) => {
    sent.push({ endpoint: subscription.endpoint, keys: subscription.keys, payload: JSON.parse(payload), options })
    const fail = state.behavior[subscription.endpoint]
    if (fail) {
      const error = new Error(fail.message ?? 'Received unexpected response code')
      error.statusCode = fail.statusCode
      throw error
    }
    return { statusCode: 201 }
  },
}
