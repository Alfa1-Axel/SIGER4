// Pruebas del despachador de Alertas Regionales que NO necesitan base de datos ni red (`npm run test:release`):
//   1. el contrato de los avisos (backend/supabase/functions/_shared/regionalAlertPayload.ts): qué dice cada aviso, cómo se
//      agrupan, cuánto dura y cómo se interpreta un fallo del servicio push;
//   2. la Edge Function dispatch-regional-alerts REAL, contra un Supabase falso y un web-push falso: autorización, tanda de
//      avisos, resultado de cada uno (enviado, sin dispositivos, fallido), limpieza de suscripciones vencidas, acuse del
//      dispositivo, y que nada sensible llegue a los registros ni a las respuestas.
// La lógica de la base (qué toca avisar, cuándo repetir, quién recibe) se prueba contra PostgreSQL en
// tests/backend/db/test_0124_regional_alerts.sql y concurrency.mjs. Nada de acá toca producción ni sale a la red.
import { register } from 'node:module'

register('./hooks.mjs', import.meta.url)
const shared = await import('../../../backend/supabase/functions/_shared/regionalAlertPayload.ts')
const { db, reset } = await import('./fake-supabase.mjs')
const push = await import('./fake-webpush.mjs')
const { loadFunction } = await import('./function-harness.mjs')

const results = []
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? ' — ' + detail : ''}`)

const A = '11111111-1111-4111-8111-111111111111'
const S = '22222222-2222-4222-8222-222222222222'
const item = (over = {}, alert = {}, station = {}) => ({
  attempt_id: 'att-1',
  ack_token: 'ack-token-0123456789abcdef',
  kind: 'emision',
  level: 'amarilla',
  notice_round: 0,
  tries: 1,
  profile_id: 'p1',
  alert_id: A,
  alert_station_id: S,
  alert: {
    code: 'AR-2026-0007', kind: 'real', status: 'activa', description: 'Incendio forestal en cercanías de Villa del Rosario',
    collaboration_needed: 'Dotaciones forestales', requesting_station_name: 'Cuartel Solicitante', reference_point: 'Ruta 5 km 12',
    location_url: 'https://maps.example/x', general_instructions: 'Presentarse en la plaza', ...alert,
  },
  station: {
    name: 'Villa del Rosario', level: 'amarilla', state: 'pendiente', red_instructions: 'Salir con autobomba y personal completo',
    red_reference_point: null, red_location_url: null, responsible_name: 'Ana Pérez', moving: false, direct_red: false, ...station,
  },
  ...over,
})
const build = (over, alert, station) => shared.buildAlertPush(item(over, alert, station), 'https://p.supabase.co/functions/v1/dispatch-regional-alerts')

// ------------------------------------------------------------------ 1. Contrato de los avisos
let b = build()
check('amarilla: título corto con el nivel, pide interacción y vuelve a vibrar', b.payload.title === 'ALERTA AMARILLA' && b.payload.require_interaction && b.payload.renotify && b.payload.type === 'alerta_regional' && b.payload.silent === false, JSON.stringify(b.payload))
check('amarilla: el texto dice quién pide, qué ocurre, dónde y qué hacer', /^Preparación\. Cuartel Solicitante solicita colaboración: Incendio forestal en cercanías de Villa del Rosario\./.test(b.payload.body) && /Lugar: Ruta 5 km 12\./.test(b.payload.body) && /Tocá para abrir y confirmar\.$/.test(b.payload.body), b.payload.body)
check('al tocar abre la convocatoria y el cuartel', b.payload.url === `/alertas-regionales/${A}?cuartel=${S}`)
check('el tag es de la convocatoria y el cuartel (el aviso nuevo reemplaza al anterior)', b.payload.tag === `alerta-${A}-${S}`)
check('opciones: urgencia alta, vence a los 10 minutos y el topic cabe en 32 caracteres [a-z0-9]', b.options.urgency === 'high' && b.options.TTL === 600 && /^[a-z0-9]{1,32}$/.test(b.options.topic), JSON.stringify(b.options))
check('el aviso lleva el token de acuse y la dirección donde acusar', b.payload.ack_token === 'ack-token-0123456789abcdef' && b.payload.ack_url === 'https://p.supabase.co/functions/v1/dispatch-regional-alerts')
b = build({ level: 'roja' }, {}, { level: 'roja' })
check('roja: dice MOVILIZACIÓN y vibra más fuerte que la amarilla', /^ALERTA ROJA/.test(b.payload.title) && /^Movilización\./.test(b.payload.body) && b.payload.vibrate.join() === shared.VIBRATE_RED.join() && shared.VIBRATE_RED.reduce((a, c) => a + c) > shared.VIBRATE_YELLOW.reduce((a, c) => a + c))
b = build({ kind: 'repeticion', notice_round: 3 })
check('repetición: dice que sigue sin confirmar y usa el MISMO tag (reemplaza, no apila)', /SIN CONFIRMAR/.test(b.payload.title) && /todavía/.test(b.payload.body) && b.payload.tag === build().payload.tag && b.payload.renotify)
b = build({ kind: 'escalada', level: 'roja' })
check('amarilla → roja: dice "AHORA ES ALERTA ROJA" y trae la instrucción extra de la roja', /AHORA ES ALERTA ROJA/.test(b.payload.title) && /Salir con autobomba/.test(b.payload.body) && b.payload.vibrate.join() === shared.VIBRATE_RED.join())
b = build({ kind: 'confirmada' })
check('confirmada por otra persona: silenciosa, se cierra sola y reemplaza al aviso (mismo tag)', b.payload.silent && b.payload.close_after_ms === 6000 && b.payload.tag === build().payload.tag && !b.payload.require_interaction && /Ana Pérez confirmó la recepción/.test(b.payload.body))
check('confirmada: vence a los 5 minutos', b.options.TTL === 300)
b = build({ kind: 'levantada', level: 'amarilla' })
check('levantada (amarilla): lo dice y distingue el nivel', /CONVOCATORIA LEVANTADA/.test(b.payload.title) && /alerta amarilla/.test(b.payload.body) && b.payload.vibrate.join() === shared.VIBRATE_LIFTED.join() && b.options.TTL === 3600)
b = build({ kind: 'levantada', level: 'roja' })
check('levantada (roja)', /alerta roja/.test(b.payload.body))
b = build({ kind: 'levantada', level: 'total' })
check('levantada (completa)', /por completo/.test(b.payload.body))
b = build({ kind: 'levantada', level: 'roja' }, {}, { moving: true, state: 'desplazandose' })
check('levantada con la unidad en movimiento: pide confirmar el retorno (texto pedido) y no se descarta sola', b.payload.body === 'Convocatoria levantada. Confirme retorno a su jurisdicción.' && b.payload.require_interaction)
b = build({ kind: 'sin_respuesta', profile_id: 'coord' })
const controlTag = b.payload.tag
check('sin respuesta (Coordinación): dice cuál cuartel, pide llamar y registrar el contacto', /SIN RESPUESTA · Villa del Rosario/.test(b.payload.title) && /Llamá al responsable y registrá el contacto/.test(b.payload.body) && b.payload.require_interaction)
check('los avisos de Coordinación tienen su propio tag y tema: no pisan el aviso del cuartel', controlTag !== build().payload.tag && controlTag.startsWith('alerta-ctl-') && /^cs/.test(b.options.topic) && b.options.topic !== build().options.topic)
b = build({ kind: 'movilizacion' })
check('movilización y retorno informan a la Coordinación sin pedir interacción', /Unidad desplazándose/.test(b.payload.title) && !b.payload.require_interaction && /Retornó a su jurisdicción/.test(build({ kind: 'retorno' }).payload.title))
check('ficha modificada / reabierta: avisan al cuartel sin urgencia', /modificó/.test(build({ kind: 'ficha_modificada' }).payload.body) && /reabrió/.test(build({ kind: 'ficha_reabierta' }).payload.body) && !build({ kind: 'ficha_reabierta' }).payload.require_interaction)

// Simulacro: nunca se confunde con una convocatoria real.
for (const kind of ['emision', 'repeticion', 'escalada', 'levantada', 'sin_respuesta', 'movilizacion', 'receptor_agregado']) {
  const d = build({ kind, level: kind === 'escalada' ? 'roja' : 'amarilla' }, { kind: 'simulacro', code: 'SIM-2026-0001' })
  check(`simulacro (${kind}): el título empieza con SIMULACRO`, d.payload.drill === true && d.payload.title.startsWith('SIMULACRO · '), d.payload.title)
}
for (const kind of ['emision', 'repeticion', 'escalada']) {
  const d = build({ kind, level: kind === 'escalada' ? 'roja' : 'amarilla' }, { kind: 'simulacro', code: 'SIM-2026-0001' })
  // La leyenda va PRIMERO: es lo que se alcanza a leer en la barra del teléfono.
  check(`simulacro (${kind}): el texto empieza con la leyenda SIMULACRO — NO MOVILIZAR RECURSOS`, d.payload.body.startsWith('SIMULACRO — NO MOVILIZAR RECURSOS. '), d.payload.body)
}
check('una convocatoria real no lleva ninguna marca de simulacro', !/SIMULACRO/.test(JSON.stringify(build({ kind: 'emision' }).payload)) && build().payload.drill === false)

// Todos los tipos, todos los textos.
const KINDS = ['emision', 'repeticion', 'escalada', 'levantada', 'sin_respuesta', 'confirmada', 'ficha_modificada', 'ficha_reabierta', 'actualizacion', 'movilizacion', 'retorno', 'receptor_agregado']
const allTexts = []
for (const kind of KINDS) {
  for (const drill of [false, true]) {
    const d = build({ kind, level: 'roja' }, { kind: drill ? 'simulacro' : 'real' }, { moving: kind === 'levantada' })
    allTexts.push(d.payload.title, d.payload.body)
    const okShape = d.payload.title.length > 0 && d.payload.body.length > 0 && d.payload.title.length <= 48 && d.payload.body.length <= 400 && JSON.stringify(d.payload).length < 2500 && /^[a-z0-9]{1,32}$/.test(d.options.topic) && d.options.TTL > 0 && d.options.urgency === 'high'
    if (!okShape) check(`aviso ${kind}${drill ? ' (simulacro)' : ''} bien formado`, false, JSON.stringify(d))
  }
}
check('los 12 tipos de aviso (real y simulacro) tienen título y texto acotados, con tema y vencimiento válidos', !results.some((x) => /^FAIL .*bien formado/.test(x)))
check('ningún texto dice "Región" (siempre "Regional")', !allTexts.some((t) => /Región/.test(t)))
check('ningún aviso lleva teléfono, dirección del mapa ni clave (solo la dirección de acuse del propio proyecto)', (() => { const { ack_url: ackUrl, ...rest } = build({ kind: 'emision' }).payload; return !/(maps\.example|https?:\/\/|tel:|wa\.me|\+54|p256dh|vapid)/i.test(JSON.stringify(rest)) && /^https:\/\/p\.supabase\.co\//.test(ackUrl) })())
check('un texto larguísimo se acorta con puntos suspensivos y sin cortar la palabra a la mitad del aviso', (() => { const x = shared.clip('palabra '.repeat(100), 110); return x.length <= 110 && x.endsWith('…') })() && shared.clip('  hola   mundo ') === 'hola mundo' && shared.clip(null) === '')
check('un aviso con descripción enorme sigue cabiendo en un push (menos de 4 KB)', JSON.stringify(build({}, { description: 'x'.repeat(5000), collaboration_needed: null, requesting_station_name: 'y'.repeat(5000) }).payload).length < 4000)
check('sin cuartel (aviso de la convocatoria): abre solo la convocatoria', build({ alert_station_id: null, station: null }).payload.url === `/alertas-regionales/${A}`)

// Fallos del servicio push.
const stale = shared.describePushError(Object.assign(new Error('Received unexpected response code'), { statusCode: 410 }))
check('410 y 404: la suscripción está vencida', stale.stale && stale.status === 410 && shared.describePushError({ statusCode: 404 }).stale)
check('429 y 503: transitorios (no vencidos)', !shared.describePushError({ statusCode: 429 }).stale && !shared.describePushError({ statusCode: 503 }).stale && shared.describePushError({ statusCode: 503 }).message === 'HTTP 503')
check('un error de red se describe sin repetir la dirección', (() => { const f = shared.describePushError(new Error('fetch failed https://fcm.googleapis.com/fcm/send/SECRETO')); return f.status === null && !/googleapis|SECRETO/.test(f.message) })())
check('un error cualquiera no filtra su texto', !/clave/.test(shared.describePushError(new Error('clave privada abc')).message))
const okR = { ok: true }
const failR = (status) => ({ ok: false, ...shared.describePushError({ statusCode: status }) })
check('resultado: sin dispositivos', JSON.stringify(shared.summarizeOutcome(0, [])) === JSON.stringify({ status: 'sin_dispositivos', subscriptions: 0, sent: 0, httpStatus: null, error: null }))
check('resultado: todos enviados', shared.summarizeOutcome(2, [okR, okR]).status === 'enviado' && shared.summarizeOutcome(2, [okR, okR]).sent === 2 && shared.summarizeOutcome(2, [okR, okR]).error === null)
check('resultado: uno enviado y uno fallido cuenta como enviado, y lo anota', (() => { const o = shared.summarizeOutcome(2, [okR, failR(503)]); return o.status === 'enviado' && o.sent === 1 && /1 de 2/.test(o.error) })())
check('resultado: todos vencidos → sin dispositivos (no se reintenta)', (() => { const o = shared.summarizeOutcome(2, [failR(410), failR(404)]); return o.status === 'sin_dispositivos' && o.sent === 0 })())
check('resultado: fallo transitorio → fallido con el código (se reintenta)', (() => { const o = shared.summarizeOutcome(1, [failR(503)]); return o.status === 'fallido' && o.httpStatus === 503 && o.error === 'HTTP 503' })())
check('resultado: vencido + transitorio → fallido (queda el que sí puede reintentarse)', shared.summarizeOutcome(2, [failR(410), failR(503)]).status === 'fallido')

// ------------------------------------------------------------------ 2. La Edge Function real
const SECRET = 'S'.repeat(40)
const SERVICE_KEY = 'clave-de-servicio-falsa'
const PROJECT = 'proyecto.supabase.co'
const fnEnv = (over = {}) => ({
  SUPABASE_URL: `https://${PROJECT}`, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY, CRON_SHARED_SECRET: SECRET,
  VAPID_PUBLIC_KEY: 'vapid-publica-falsa', VAPID_PRIVATE_KEY: 'vapid-privada-falsa', ...over,
})
const logs = []
const originalConsole = { log: console.log, warn: console.warn, error: console.error }
for (const level of ['log', 'warn', 'error']) console[level] = (...args) => logs.push(args.join(' '))

const call = async (handler, { method = 'POST', headers = { 'x-cron-secret': SECRET, 'Content-Type': 'application/json' }, body, raw } = {}) => {
  const res = await handler(new Request('https://x.supabase.co/functions/v1/dispatch-regional-alerts', { method, headers, body: method === 'GET' || method === 'HEAD' || method === 'OPTIONS' ? undefined : (raw ?? (body === undefined ? undefined : JSON.stringify(body))) }))
  let json = null
  try { json = await res.clone().json() } catch { /* sin cuerpo */ }
  return { status: res.status, body: json, text: await res.text(), headers: res.headers }
}
const fresh = async (over) => {
  reset()
  push.reset()
  logs.length = 0
  return loadFunction(fnEnv(over), 'dispatch-regional-alerts')
}
const sub = (id, profile, n = id) => ({ id, profile_id: profile, endpoint: `https://push.example/endpoint/${n}-SECRETO`, p256dh_key: `p256dh-${n}`, auth_key: `auth-${n}` })
const claimed = (...rows) => { db.claim = rows }
const claimCalls = () => db.calls.filter((c) => c.fn === 'regional_alert_claim_attempts')

let h = await fresh()
let r = await call(h, { method: 'GET' })
check('función: GET → 405', r.status === 405)
r = await call(h, { method: 'OPTIONS' })
check('función: OPTIONS responde con CORS (el acuse del service worker lo necesita)', r.headers.get('access-control-allow-origin') === '*' && /content-type/.test(r.headers.get('access-control-allow-headers') ?? ''))
r = await call(h, { headers: { 'Content-Type': 'application/json' }, body: {} })
check('función: sin secreto → 401, sin tocar la base', r.status === 401 && db.calls.length === 0, r.text)
r = await call(h, { headers: { 'x-cron-secret': 'otro', 'Content-Type': 'application/json' }, body: {} })
check('función: secreto equivocado → 401, sin tocar la base', r.status === 401 && db.calls.length === 0)
r = await call(h, { headers: { 'x-cron-secret': `  ${SECRET}\n`, 'Content-Type': 'application/json' }, body: {} })
check('función: el secreto con espacios o salto de línea se compara recortado (igual que send-push-system)', r.status === 200 && r.body.ok === true, r.text)
r = await call(h, { raw: '{no es json' })
check('función: JSON roto → 400', r.status === 400)
r = await call(h, { raw: '[1,2]' })
check('función: un cuerpo que no es objeto → 400', r.status === 400)
db.calls.length = 0
r = await call(h, { body: { action: 'borrar-todo' } })
check('función: una acción desconocida con secreto → 400, sin tocar la base', r.status === 400 && db.calls.length === 0)
db.calls.length = 0
r = await call(h, { body: { source: 'kick' } })
check('función: el llamado de la base ({"source":"kick"}) despacha', r.status === 200 && r.body.claimed === 0 && claimCalls().length === 1)
r = await call(h, { body: { action: 'dispatch' } })
check('función: action "dispatch" también despacha', r.status === 200)
r = await call(h, { headers: { 'Content-Type': 'application/json', 'x-cron-secret': SECRET } })
check('función: sin cuerpo despacha (la base puede llamar vacía)', r.status === 200)

for (const [name, over] of [['sin CRON_SHARED_SECRET', { CRON_SHARED_SECRET: undefined }], ['sin SUPABASE_URL', { SUPABASE_URL: undefined }], ['sin la clave de servicio', { SUPABASE_SERVICE_ROLE_KEY: undefined }]]) {
  h = await fresh(over)
  r = await call(h, { body: {} })
  check(`función: ${name} → 500 y no despacha`, r.status === 500 && db.calls.length === 0 && !/clave-de-servicio|S{20}/.test(r.text), r.text)
}
h = await fresh({ VAPID_PRIVATE_KEY: undefined })
r = await call(h, { body: {} })
check('función: sin claves VAPID → 500 SIN tomar avisos (no los deja "enviando")', r.status === 500 && claimCalls().length === 0, r.text)

// Una tanda completa.
h = await fresh()
db.subscriptions = [sub('s1a', 'p1', 'a'), sub('s1b', 'p1', 'b'), sub('s2', 'p2'), sub('s3', 'p3'), sub('sx', 'otra-persona')]
push.state.behavior = { [db.subscriptions[2].endpoint]: { statusCode: 410 }, [db.subscriptions[3].endpoint]: { statusCode: 503, message: `fallo en ${db.subscriptions[3].endpoint}` } }
claimed(
  item({ attempt_id: 'att-1', profile_id: 'p1' }),
  item({ attempt_id: 'att-2', profile_id: 'p2', kind: 'repeticion', ack_token: 'ack-token-bbbbbbbbbbbbbbbb' }),
  item({ attempt_id: 'att-3', profile_id: 'p3', ack_token: 'ack-token-cccccccccccccccc' }),
  item({ attempt_id: 'att-4', profile_id: 'p4', ack_token: 'ack-token-dddddddddddddddd' }),
)
r = await call(h, { body: {} })
const fin = Object.fromEntries(db.finished.map((f) => [f.id, f]))
check('función: tanda de cuatro avisos → 200, los cuatro quedan resueltos una sola vez', r.status === 200 && r.body.claimed === 4 && db.finished.length === 4 && Object.keys(fin).length === 4, r.text)
check('...att-1: dos dispositivos, los dos enviados → "enviado" 2 de 2', fin['att-1']?.status === 'enviado' && fin['att-1'].subscriptions === 2 && fin['att-1'].sent === 2 && fin['att-1'].error === null, JSON.stringify(fin['att-1']))
check('...att-2: su dirección está vencida (410) → "sin_dispositivos"', fin['att-2']?.status === 'sin_dispositivos' && fin['att-2'].sent === 0, JSON.stringify(fin['att-2']))
check('...att-3: el servicio push falló (503) → "fallido" con el código, para reintentar', fin['att-3']?.status === 'fallido' && fin['att-3'].httpStatus === 503 && fin['att-3'].error === 'HTTP 503', JSON.stringify(fin['att-3']))
check('...att-4: sin ningún dispositivo registrado → "sin_dispositivos"', fin['att-4']?.status === 'sin_dispositivos' && fin['att-4'].subscriptions === 0, JSON.stringify(fin['att-4']))
check('...la suscripción vencida se borra y las demás no', db.deletedSubscriptions.join() === 's2' && db.subscriptions.some((s) => s.id === 's3') && db.subscriptions.some((s) => s.id === 'sx'))
check('...solo se mandó a los dispositivos de quien correspondía (4 envíos, nunca a otra persona)', push.sent.length === 4 && !push.sent.some((s) => /otra-persona|sx/.test(s.endpoint)), String(push.sent.length))
const first = push.sent.find((s) => s.payload.ack_token === 'ack-token-0123456789abcdef')
check('...el aviso enviado lleva el token de acuse, la dirección de acuse del propio proyecto y opciones de urgencia', first.payload.ack_url === `https://${PROJECT}/functions/v1/dispatch-regional-alerts` && first.options.urgency === 'high' && first.options.TTL === 600 && /^[a-z0-9]{1,32}$/.test(first.options.topic) && first.keys.p256dh.startsWith('p256dh-'))
check('...se usaron las claves VAPID configuradas', push.state.vapid?.hasPublic && push.state.vapid?.hasPrivate)
check('...cada persona recibió el aviso de SU aviso (la repetición dice "sin confirmar")', push.sent.find((s) => s.endpoint === db.subscriptions.find?.((x) => x.id === 's2')?.endpoint || /s2-SECRETO/.test(s.endpoint))?.payload.title.includes('SIN CONFIRMAR') === true)
const everything = JSON.stringify({ finished: db.finished, response: r.text, logs })
check('...ni los registros, ni la respuesta, ni lo informado a la base llevan direcciones de suscripción, claves, token de acuse ni secretos', !/(SECRETO|push\.example|p256dh-|auth-[a-d]|ack-token-|clave-de-servicio|SSSSSSSS|vapid-privada)/.test(everything), everything.slice(0, 300))
check('...el registro de la corrida solo trae cantidades', logs.length === 1 && /tomados=4 enviados=1 sin_dispositivos=2 fallidos=1 vencidas=1/.test(logs[0]), logs.join(' | '))
check('...la función usó la clave de servicio para hablar con la base', db.calls.every((c) => c.key === SERVICE_KEY && c.url === `https://${PROJECT}`))

// Tamaño de la tanda.
for (const [name, body, expected] of [['por defecto', {}, 50], ['pedido de 500 → tope de 100', { limit: 500 }, 100], ['pedido de 0 → mínimo 1', { limit: 0 }, 1], ['pedido de 7', { limit: 7 }, 7], ['pedido que no es número', { limit: 'mucho' }, 50]]) {
  h = await fresh()
  await call(h, { body })
  check(`función: tamaño de la tanda ${name}`, db.claimLimits.join() === String(expected), db.claimLimits.join())
}

// Fallas de la base.
h = await fresh()
db.failClaim = true
r = await call(h, { body: {} })
check('función: si la base no entrega los avisos → 500 sin mostrar el detalle interno', r.status === 500 && !/detalle interno/.test(r.text) && db.finished.length === 0, r.text)
h = await fresh()
db.failSubscriptions = true
claimed(item({ attempt_id: 'att-1' }), item({ attempt_id: 'att-2', profile_id: 'p2' }))
r = await call(h, { body: {} })
check('función: si no puede leer los dispositivos, devuelve los avisos a la cola (fallidos para reintentar)', r.status === 500 && db.finished.length === 2 && db.finished.every((f) => f.status === 'fallido') && push.sent.length === 0 && !/detalle interno/.test(r.text), r.text)
h = await fresh()
claimed(item({ attempt_id: 'att-9', alert: null }))
r = await call(h, { body: {} })
check('función: un aviso mal formado no tumba la tanda: queda "fallido" y la función responde', r.status === 200 && db.finished.length === 1 && db.finished[0].status === 'fallido' && db.finished[0].error === 'No se pudo armar el aviso', r.text)

// Acuse del dispositivo.
h = await fresh()
db.validTokens.add('token-de-acuse-valido-1')
r = await call(h, { headers: { 'Content-Type': 'application/json' }, body: { action: 'ack', token: 'token-de-acuse-valido-1' } })
check('acuse: un token válido se acepta SIN secreto (lo manda el service worker)', r.status === 200 && r.body.ok === true && db.acks.length === 1, r.text)
r = await call(h, { headers: { 'Content-Type': 'application/json' }, body: { action: 'ack', token: 'token-de-acuse-valido-1' } })
check('acuse: el mismo token otra vez → false (un solo uso)', r.status === 200 && r.body.ok === false)
r = await call(h, { headers: { 'Content-Type': 'application/json' }, body: { action: 'ack', token: 'token-inventado-0000' } })
check('acuse: un token que no existe → false', r.body.ok === false)
const before = db.acks.length
for (const token of ['corto', '', 'x'.repeat(200), 12345678901234567890, null, undefined, { a: 1 }]) {
  r = await call(h, { headers: { 'Content-Type': 'application/json' }, body: { action: 'ack', token } })
  if (r.body?.ok !== false) check(`acuse: token inválido (${typeof token}) rechazado`, false, r.text)
}
check('acuse: tokens demasiado cortos, largos o que no son texto → false sin llegar a la base', db.acks.length === before)
check('acuse: nunca devuelve nada más que true o false', JSON.stringify(r.body) === '{"ok":false}')
r = await call(h, { headers: { 'Content-Type': 'application/json' }, body: { action: 'dispatch' } })
check('despachar sin secreto sigue prohibido aunque el acuse no lo pida', r.status === 401)

for (const level of ['log', 'warn', 'error']) console[level] = originalConsole[level]

// ------------------------------------------------------------------ Resumen
console.log(results.join('\n'))
const passed = results.filter((x) => x.startsWith('PASS')).length
const failed = results.filter((x) => x.startsWith('FAIL')).length
console.log(`\n${passed} PASS, ${failed} FAIL`)
process.exit(failed ? 1 : 0)
