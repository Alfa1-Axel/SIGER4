// Contrato de los avisos de Alertas Regionales (Edge Function dispatch-regional-alerts y service worker src/sw.ts).
//
// Solo funciones puras, sin Deno ni red: las prueba `npm run test:release` en Node (tests/backend/release/check.mjs) y las usa la
// Edge Function REAL. La base (regional_alert_claim_attempts, migración 0129) decide A QUIÉN y QUÉ tipo de aviso toca; acá se
// decide cómo se escribe y con qué opciones viaja.
//
// Lo que NO hace ni promete (límites de una PWA, ver docs/alertas-regionales.md):
//   * "Enviado" significa que el servicio push aceptó el mensaje, no que el aparato lo mostró ni que alguien lo vio.
//   * No evita el silencio ni el No molestar del teléfono, no abre la aplicación sola y no garantiza un sonido propio con la
//     aplicación cerrada: el sonido distinto y la pantalla completa son de la aplicación abierta.
//   * El texto nunca lleva claves, direcciones de suscripción ni teléfonos.

export type AttemptKind =
  | 'emision' | 'repeticion' | 'escalada' | 'levantada' | 'sin_respuesta' | 'confirmada' | 'ficha_modificada'
  | 'ficha_reabierta' | 'actualizacion' | 'movilizacion' | 'retorno' | 'receptor_agregado'

export interface ClaimedAttempt {
  attempt_id: string
  ack_token: string
  kind: AttemptKind
  level: string | null
  notice_round: number
  tries: number
  profile_id: string | null
  alert_id: string
  alert_station_id: string | null
  alert: {
    code: string
    kind: 'real' | 'simulacro' | string
    status: string
    description: string | null
    collaboration_needed: string | null
    requesting_station_name: string | null
    reference_point: string | null
    location_url: string | null
    general_instructions: string | null
  }
  station: {
    name: string | null
    level: string | null
    state: string | null
    red_instructions: string | null
    red_reference_point: string | null
    red_location_url: string | null
    responsible_name: string | null
    moving: boolean
    direct_red: boolean
  } | null
}

export interface AlertPushPayload {
  title: string
  body: string
  url: string
  tag: string
  type: 'alerta_regional'
  alert_kind: AttemptKind
  level: string | null
  drill: boolean
  renotify: boolean
  require_interaction: boolean
  silent: boolean
  vibrate: number[]
  close_after_ms: number | null
  alert_id: string
  alert_station_id: string | null
  ack_token: string
  ack_url: string | null
}

export interface AlertPushOptions {
  TTL: number
  urgency: 'high'
  topic: string
}

// Avisos que le llegan a la Coordinación (no al cuartel): tienen su propio tag y no reemplazan el aviso del cuartel.
export const CONTROL_KINDS: readonly AttemptKind[] = ['sin_respuesta', 'movilizacion', 'retorno']
// Avisos que le piden algo al cuartel y se repiten hasta que alguien confirme.
export const URGENT_KINDS: readonly AttemptKind[] = ['emision', 'repeticion', 'escalada', 'receptor_agregado', 'actualizacion']

export const VIBRATE_RED = [800, 200, 800, 200, 800, 200, 800]
export const VIBRATE_YELLOW = [500, 200, 500, 200, 500]
export const VIBRATE_LIFTED = [200, 100, 200, 100, 200, 100, 200]
export const VIBRATE_INFO = [200, 100, 200]

const MAX_TEXT = 110

// Leyenda obligatoria de todo simulacro (la misma que muestra la aplicación).
export const DRILL_LEGEND = 'SIMULACRO — NO MOVILIZAR RECURSOS'

export function clip(text: string | null | undefined, max = MAX_TEXT): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean
}

const levelWord = (level: string | null | undefined): string => (level === 'roja' ? 'roja' : level === 'amarilla' ? 'amarilla' : '')

export function isControlKind(kind: string): boolean {
  return (CONTROL_KINDS as readonly string[]).includes(kind)
}

// El destino al tocar la notificación: siempre la convocatoria, con el cuartel si lo hay. Solo identificadores, nada más.
export function alertUrl(alertId: string, stationId: string | null): string {
  return `/alertas-regionales/${alertId}${stationId ? `?cuartel=${stationId}` : ''}`
}

// El tag hace que un aviso nuevo REEMPLACE al anterior del mismo cuartel (la repetición, la confirmación o el levantamiento
// no apilan notificaciones). Los avisos de Coordinación llevan su propio tag para no pisarse con los del cuartel.
export function alertTag(kind: AttemptKind, alertId: string, stationId: string | null): string {
  if (isControlKind(kind)) return `alerta-ctl-${alertId}-${stationId ?? 'general'}-${kind}`
  return `alerta-${alertId}-${stationId ?? 'general'}`
}

const TOPIC_CODE: Record<string, string> = { sin_respuesta: 's', movilizacion: 'm', retorno: 'r' }

// Topic (RFC 8030): si el aparato está sin conexión, el servicio push guarda solo el último aviso de este tema. Evita que al
// reconectarse lleguen diez repeticiones juntas. 32 caracteres como máximo, solo [a-z0-9].
export function alertTopic(kind: AttemptKind, alertId: string, stationId: string | null): string {
  const base = (stationId ?? alertId).replace(/[^a-z0-9]/gi, '').toLowerCase()
  return `${isControlKind(kind) ? `c${TOPIC_CODE[kind] ?? 'x'}` : 'ar'}${base}`.slice(0, 32)
}

export function alertTtl(kind: AttemptKind): number {
  if ((URGENT_KINDS as readonly string[]).includes(kind) || kind === 'sin_respuesta') return 600 // vuelve a salir cada 60 segundos
  if (kind === 'confirmada') return 300
  return 3600
}

// Arma lo que ve la persona. Voseo y "Regional" como en el resto de la aplicación. Un simulacro lo dice en el título Y en el
// texto: nunca se puede confundir con una convocatoria real.
export function buildAlertPush(item: ClaimedAttempt, ackUrl: string | null): { payload: AlertPushPayload; options: AlertPushOptions } {
  const kind = item.kind
  const drill = item.alert.kind === 'simulacro'
  const code = item.alert.code
  const station = item.station
  const stationName = station?.name ?? 'el cuartel'
  const level = item.level ?? station?.level ?? null
  const lw = levelWord(level)
  // Título corto y reconocible a primera vista (en la barra del teléfono se corta cerca de los 40 caracteres): primero si es
  // simulacro, después el nivel. El cuerpo empieza por lo que más importa y termina con lo que hay que hacer.
  const prefix = drill ? 'SIMULACRO · ' : ''
  const drillLead = drill ? `${DRILL_LEGEND}. ` : ''
  const what = clip(item.alert.description || item.alert.collaboration_needed, 100).replace(/[.\s]+$/, '')
  const place = clip(item.alert.reference_point, 60).replace(/[.\s]+$/, '')
  const where = place ? ` Lugar: ${place}.` : ''
  const from = clip(item.alert.requesting_station_name, 60) || 'Un cuartel'
  const open = 'Tocá para abrir y confirmar.'

  let title: string
  let body: string
  let vibrate = VIBRATE_INFO
  let requireInteraction = false
  let silent = false
  let renotify = false
  let closeAfterMs: number | null = null

  switch (kind) {
    case 'emision':
    case 'receptor_agregado':
    case 'actualizacion': {
      const red = level === 'roja'
      title = `${prefix}ALERTA ${red ? 'ROJA' : 'AMARILLA'}`
      const lead = red ? 'Movilización.' : 'Preparación.'
      body = `${drillLead}${kind === 'actualizacion' ? 'Se actualizó la convocatoria. ' : ''}${lead} ${from} solicita colaboración${what ? `: ${what}` : ''}.${where} ${open}`
      vibrate = red ? VIBRATE_RED : VIBRATE_YELLOW
      requireInteraction = true
      renotify = true
      break
    }
    case 'repeticion': {
      const red = level === 'roja'
      title = `${prefix}ALERTA ${red ? 'ROJA' : 'AMARILLA'} SIN CONFIRMAR`
      body = `${drillLead}Nadie de ${stationName} confirmó la recepción todavía.${what ? ` ${what}.` : ''}${where} ${open}`
      vibrate = red ? VIBRATE_RED : VIBRATE_YELLOW
      requireInteraction = true
      renotify = true
      break
    }
    case 'escalada': {
      title = `${prefix}AHORA ES ALERTA ROJA`
      const extra = clip(station?.red_instructions, 140)
      body = `${drillLead}${stationName} pasó de amarilla a roja: hay que movilizarse.${extra ? ` ${extra}` : ''}${where} ${open}`
      vibrate = VIBRATE_RED
      requireInteraction = true
      renotify = true
      break
    }
    case 'confirmada': {
      title = `${prefix}Alerta ${lw} recibida`.replace('  ', ' ')
      body = `${clip(station?.responsible_name, 60) || 'Otra persona'} confirmó la recepción por ${stationName}. No hace falta que respondas.`
      silent = true
      closeAfterMs = 6000
      break
    }
    case 'levantada': {
      title = `${prefix}CONVOCATORIA LEVANTADA`
      if (station?.moving) {
        body = 'Convocatoria levantada. Confirme retorno a su jurisdicción.'
        requireInteraction = true
      } else if (level === 'amarilla') {
        body = 'Se levantó la alerta amarilla. Ya no hace falta preparar recursos.'
      } else if (level === 'roja') {
        body = 'Se levantó la alerta roja.'
      } else {
        body = 'La convocatoria se levantó por completo.'
      }
      if (drill) body = `${drillLead}${body}`
      vibrate = VIBRATE_LIFTED
      renotify = true
      break
    }
    case 'sin_respuesta': {
      title = `${prefix}SIN RESPUESTA · ${clip(stationName, 20)}`
      body = `${drillLead}${stationName} no confirmó la alerta ${lw || ''} en 5 minutos (${code}). Llamá al responsable y registrá el contacto.`.replace('  ', ' ')
      vibrate = VIBRATE_RED
      requireInteraction = true
      renotify = true
      break
    }
    case 'movilizacion': {
      title = `${prefix}Unidad desplazándose`
      body = `${drillLead}${stationName} confirmó la salida (${code}).`
      break
    }
    case 'retorno': {
      title = `${prefix}Retornó a su jurisdicción`
      body = `${stationName} confirmó el retorno (${code}).`
      break
    }
    case 'ficha_modificada': {
      title = `${prefix}Ficha de recursos modificada`
      body = `La Coordinación modificó la ficha de recursos de tu cuartel (${code}). Revisala.`
      break
    }
    case 'ficha_reabierta': {
      title = `${prefix}Ficha de recursos reabierta`
      body = `La Coordinación reabrió la ficha de recursos de tu cuartel (${code}). Corregila y volvé a enviarla.`
      break
    }
    default: {
      title = `${prefix}Alertas Regionales`
      body = `Hay novedades en la convocatoria (${code}).`
    }
  }

  const payload: AlertPushPayload = {
    title,
    body,
    url: alertUrl(item.alert_id, item.alert_station_id),
    tag: alertTag(kind, item.alert_id, item.alert_station_id),
    type: 'alerta_regional',
    alert_kind: kind,
    level,
    drill,
    renotify,
    require_interaction: requireInteraction,
    silent,
    vibrate,
    close_after_ms: closeAfterMs,
    alert_id: item.alert_id,
    alert_station_id: item.alert_station_id,
    ack_token: item.ack_token,
    ack_url: ackUrl,
  }
  return { payload, options: { TTL: alertTtl(kind), urgency: 'high', topic: alertTopic(kind, item.alert_id, item.alert_station_id) } }
}

// Cómo salió un envío. Nunca devuelve la dirección de la suscripción, claves ni el cuerpo de la respuesta del servicio push.
export interface PushFailure {
  status: number | null
  stale: boolean
  message: string
}

export function describePushError(err: unknown): PushFailure {
  const raw = (err as { statusCode?: unknown } | null)?.statusCode
  const status = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
  const stale = status === 404 || status === 410
  let message: string
  if (status !== null) message = `HTTP ${status}`
  else if (err instanceof Error && /timeout|timed out|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|fetch failed/i.test(err.message)) message = 'Sin conexión con el servicio push'
  else message = 'Error de envío'
  return { status, stale, message }
}

// Resultado de un aviso a partir de lo que pasó con cada dispositivo de la persona.
export interface AttemptOutcome {
  status: 'enviado' | 'sin_dispositivos' | 'fallido'
  subscriptions: number
  sent: number
  httpStatus: number | null
  error: string | null
}

export function summarizeOutcome(subscriptions: number, results: Array<{ ok: true } | ({ ok: false } & PushFailure)>): AttemptOutcome {
  if (subscriptions === 0) return { status: 'sin_dispositivos', subscriptions: 0, sent: 0, httpStatus: null, error: null }
  const sent = results.filter((r) => r.ok).length
  const failures = results.filter((r): r is { ok: false } & PushFailure => !r.ok)
  if (sent > 0) {
    const error = failures.length ? `${failures.length} de ${subscriptions} dispositivos fallaron (${[...new Set(failures.map((f) => f.message))].join(', ')})` : null
    return { status: 'enviado', subscriptions, sent, httpStatus: 201, error }
  }
  // Ningún dispositivo recibió nada. Si todas las direcciones están vencidas (404/410) ya no hay a dónde mandar: no se reintenta.
  if (failures.length > 0 && failures.every((f) => f.stale)) {
    return { status: 'sin_dispositivos', subscriptions, sent: 0, httpStatus: failures[0].status, error: 'Todas las suscripciones estaban vencidas' }
  }
  const last = failures.find((f) => !f.stale) ?? failures[0]
  return { status: 'fallido', subscriptions, sent: 0, httpStatus: last?.status ?? null, error: last?.message ?? 'Error de envío' }
}
