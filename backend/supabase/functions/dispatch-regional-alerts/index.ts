// SIGER4 - Edge Function: dispatch-regional-alerts
//
// Despachador de avisos de Alertas Regionales (Web Push). No depende de que la Coordinación tenga la aplicación abierta: la
// tarea programada de la base (pg_cron, migración 0129: regional_alerts_run()) decide qué avisos tocan (la repetición cada 60
// segundos, la falta de respuesta a los 5 minutos) y los deja en regional_alert_push_attempts; esta función los toma, los
// manda y deja registrado cómo salió cada uno. La base también la llama apenas se crea un aviso (regional_alerts_kick()), para
// que el primero no espere a la próxima corrida.
//
// Dos usos, los dos sin JWT de usuario (se despliega con --no-verify-jwt, igual que send-push-system):
//   1. Despacho (POST sin "action", o con action = "dispatch"): exige el header "x-cron-secret" con el valor de
//      CRON_SHARED_SECRET, el mismo mecanismo seguro que ya usa send-push-system. Sin eso, 401.
//   2. Acuse del dispositivo (POST {"action":"ack","token":"..."}): lo llama el service worker cuando el aparato procesó la
//      notificación. No lleva secreto: el token es de un solo uso, de 128 bits, y solo marca "procesado por el dispositivo"
//      en ese aviso. No devuelve nada más que true o false.
//
// Tres cosas distintas, nunca mezcladas (por eso hay tres marcas en la base):
//   * "enviado": el servicio push aceptó el mensaje (sent_at).
//   * "procesado por el dispositivo": el service worker lo recibió y lo mostró (processed_at, acuse de arriba).
//   * "confirmado por una persona": quien recibió abrió la alerta y confirmó (regional_alert_confirmations).
//
// Idempotencia y concurrencia: regional_alert_claim_attempts toma cada aviso con FOR UPDATE SKIP LOCKED, así que dos
// despachadores a la vez nunca mandan el mismo; un aviso trabado más de 2 minutos lo retoma otro; los fallos se reintentan hasta
// tres veces. Lo que ya no corresponde (el cuartel confirmó, la convocatoria se levantó) la base lo descarta antes de entregarlo.
//
// Registros: solo cantidades y códigos HTTP. Nunca claves, direcciones de suscripción, tokens ni textos de avisos.
//
// Despliegue (desde backend/): `supabase functions deploy dispatch-regional-alerts --no-verify-jwt`.
// Secretos: CRON_SHARED_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (los mismos de send-push-system).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'
import webpush from 'npm:web-push@3.6.7'
import { buildAlertPush, describePushError, summarizeOutcome } from '../_shared/regionalAlertPayload.ts'
import type { ClaimedAttempt, PushFailure } from '../_shared/regionalAlertPayload.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
const CRON_SHARED_SECRET = Deno.env.get('CRON_SHARED_SECRET')
const VAPID_PUBLIC_KEY = Deno.env.get('VAPID_PUBLIC_KEY')
const VAPID_PRIVATE_KEY = Deno.env.get('VAPID_PRIVATE_KEY')
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:informatica@r4bomberos.org.ar'

// El acuse lo manda el service worker desde el origen de la aplicación: necesita CORS.
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'x-cron-secret, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 100

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } })
}

interface SubscriptionRow {
  id: string
  profile_id: string
  endpoint: string
  p256dh_key: string
  auth_key: string
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS })
  if (req.method !== 'POST') return jsonResponse({ ok: false, error: 'Método no permitido.' }, 405)

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !CRON_SHARED_SECRET) {
    return jsonResponse({ ok: false, error: 'Función no configurada: falta SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY/CRON_SHARED_SECRET.' }, 500)
  }

  let body: { action?: unknown; token?: unknown; limit?: unknown; source?: unknown } = {}
  try {
    const text = await req.text()
    if (text.trim()) body = JSON.parse(text)
  } catch {
    return jsonResponse({ ok: false, error: 'Solicitud inválida.' }, 400)
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return jsonResponse({ ok: false, error: 'Solicitud inválida.' }, 400)

  const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

  // 2. Acuse del dispositivo. Sin secreto: lo autentica el token de un solo uso.
  if (body.action === 'ack') {
    const token = typeof body.token === 'string' ? body.token.trim() : ''
    if (token.length < 16 || token.length > 128) return jsonResponse({ ok: false })
    const { data, error } = await supabaseAdmin.rpc('regional_alert_ack_attempt', { p_token: token })
    if (error) return jsonResponse({ ok: false })
    return jsonResponse({ ok: data === true })
  }

  // 1. Despacho. trim() en los dos lados, igual que send-push-system: un salto de línea pegado por error en el secreto
  // rompería la comparación sin dejar ninguna pista.
  const providedSecret = req.headers.get('x-cron-secret')?.trim()
  if (!providedSecret || providedSecret !== CRON_SHARED_SECRET.trim()) {
    return jsonResponse({ ok: false, error: 'No autorizado.' }, 401)
  }
  if (body.action !== undefined && body.action !== 'dispatch') return jsonResponse({ ok: false, error: 'Acción no válida.' }, 400)
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    return jsonResponse({ ok: false, error: 'Push no configurado (faltan VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY).' }, 500)
  }

  const requested = typeof body.limit === 'number' && Number.isFinite(body.limit) ? Math.floor(body.limit) : DEFAULT_LIMIT
  const limit = Math.min(Math.max(requested, 1), MAX_LIMIT)

  const { data: claimed, error: claimError } = await supabaseAdmin.rpc('regional_alert_claim_attempts', { p_limit: limit })
  if (claimError) return jsonResponse({ ok: false, error: 'No se pudieron tomar los avisos pendientes.' }, 500)
  const items = (Array.isArray(claimed) ? claimed : []) as ClaimedAttempt[]
  if (!items.length) return jsonResponse({ ok: true, claimed: 0, sent: 0 })

  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY)

  // Los dispositivos de todas las personas que reciben algo en esta tanda, en una sola consulta.
  const profileIds = [...new Set(items.map((i) => i.profile_id).filter((p): p is string => Boolean(p)))]
  const subscriptionsByProfile = new Map<string, SubscriptionRow[]>()
  if (profileIds.length) {
    const { data: subscriptions, error: subsError } = await supabaseAdmin
      .from('push_subscriptions')
      .select('id, profile_id, endpoint, p256dh_key, auth_key')
      .in('profile_id', profileIds)
    if (subsError) {
      // Sin poder leer los dispositivos no se puede mandar ni descartar nada: todo vuelve a la cola para la próxima corrida.
      await Promise.all(items.map((item) => supabaseAdmin.rpc('regional_alert_finish_attempt', {
        p_id: item.attempt_id, p_status: 'fallido', p_subscriptions: null, p_sent: null, p_http_status: null, p_error: 'No se pudieron leer los dispositivos',
      })))
      return jsonResponse({ ok: false, error: 'No se pudieron leer los dispositivos.' }, 500)
    }
    for (const sub of (subscriptions ?? []) as SubscriptionRow[]) {
      const list = subscriptionsByProfile.get(sub.profile_id) ?? []
      list.push(sub)
      subscriptionsByProfile.set(sub.profile_id, list)
    }
  }

  const ackUrl = `${SUPABASE_URL.replace(/\/+$/, '')}/functions/v1/dispatch-regional-alerts`
  const staleSubscriptionIds = new Set<string>()
  const totals = { sent: 0, sin_dispositivos: 0, fallido: 0 }

  await Promise.all(
    items.map(async (item) => {
      const subs = item.profile_id ? subscriptionsByProfile.get(item.profile_id) ?? [] : []
      let outcome
      try {
        const { payload, options } = buildAlertPush(item, ackUrl)
        const text = JSON.stringify(payload)
        const results = await Promise.all(
          subs.map(async (sub): Promise<{ ok: true } | ({ ok: false } & PushFailure)> => {
            try {
              await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh_key, auth: sub.auth_key } }, text, options)
              return { ok: true }
            } catch (err) {
              const failure = describePushError(err)
              if (failure.stale) staleSubscriptionIds.add(sub.id)
              return { ok: false, ...failure }
            }
          }),
        )
        outcome = summarizeOutcome(subs.length, results)
      } catch {
        outcome = { status: 'fallido' as const, subscriptions: subs.length, sent: 0, httpStatus: null, error: 'No se pudo armar el aviso' }
      }
      if (outcome.status === 'enviado') totals.sent += 1
      else if (outcome.status === 'sin_dispositivos') totals.sin_dispositivos += 1
      else totals.fallido += 1
      await supabaseAdmin.rpc('regional_alert_finish_attempt', {
        p_id: item.attempt_id,
        p_status: outcome.status,
        p_subscriptions: outcome.subscriptions,
        p_sent: outcome.sent,
        p_http_status: outcome.httpStatus,
        p_error: outcome.error,
      })
    }),
  )

  // Las direcciones que el servicio push dio por vencidas (404/410) se borran, como en send-push-system.
  if (staleSubscriptionIds.size) {
    await supabaseAdmin.from('push_subscriptions').delete().in('id', [...staleSubscriptionIds])
  }

  console.log(`dispatch-regional-alerts: tomados=${items.length} enviados=${totals.sent} sin_dispositivos=${totals.sin_dispositivos} fallidos=${totals.fallido} vencidas=${staleSubscriptionIds.size}`)
  return jsonResponse({ ok: true, claimed: items.length, sent: totals.sent, sin_dispositivos: totals.sin_dispositivos, fallidos: totals.fallido, removed: staleSubscriptionIds.size })
})
