// Pruebas de la lógica pura de Alertas Regionales en la aplicación (`npm run test:release`), sin navegador ni red:
//   1. enlace de ubicación (frontend/src/lib/locationLink.ts): qué enlaces acepta, cuáles rechaza y cuándo toma coordenadas;
//   2. simulacro rápido (frontend/src/lib/regionalAlertDrillTemplate.ts): los datos predefinidos, el aviso de lo que falta y lo que
//      se manda a la base;
//   3. apertura de un aviso del sistema (frontend/src/lib/pushOpen.ts): destino seguro y a qué ventana llevar a la persona;
//   4. cierre de avisos viejos de la barra del sistema (frontend/src/lib/alertNotifications.ts);
//   5. tocar un aviso (frontend/src/lib/pushOpen.ts, la misma función que usa el service worker): con la aplicación abierta, desactualizada
//      o cerrada, y con cada paso de la plataforma (focus, navigate, openWindow) forzado a fallar;
//   6. la puerta global (frontend/src/lib/alertGate.ts): qué alerta se muestra, en qué orden y cuándo no;
//   7. la notificación del sistema (backend/supabase/functions/_shared/regionalAlertPayload.ts y frontend/src/sw.ts) y el
//      diagnóstico de recepción de Mi perfil y ajustes.
// Lo que corre en el teléfono (pantalla completa, sonido, vibración) lo recorre tests/frontend/ui/alerts-flow.mjs en un navegador.
import { register } from 'node:module'
import { readFileSync } from 'node:fs'

register('./hooks.mjs', import.meta.url)
const lib = (name) => import(`../../../frontend/src/lib/${name}.ts`)
const { parseLocationLink, locationTarget, safeLocationLink, coordinatesFromUrl, LOCATION_URL_MAX } = await lib('locationLink')
const drill = await lib('regionalAlertDrillTemplate')
const open = await lib('pushOpen')
const stale = await lib('alertNotifications')

const results = []
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? ' — ' + detail : ''}`)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// ------------------------------------------------------------------ 1. Enlace de ubicación
check('vacío no es un error: el enlace es opcional', parseLocationLink('') === null && parseLocationLink('   ') === null && parseLocationLink(null) === null && parseLocationLink(undefined) === null)
const google = parseLocationLink('https://www.google.com/maps/place/Villa+del+Rosario/@-31.5500,-63.5300,14z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!7e2!8m2!3d-31.5612!4d-63.5301')
check('Google Maps: toma el punto marcado (!3d!4d) antes que el centro del mapa', google?.ok === true && google.value.provider === 'google' && google.value.latitude === -31.5612 && google.value.longitude === -63.5301, JSON.stringify(google))
check('Google Maps con @lat,lng: toma el centro del mapa', same(parseLocationLink('https://www.google.com/maps/@-31.62,-63.41,15z')?.value && [parseLocationLink('https://www.google.com/maps/@-31.62,-63.41,15z').value.latitude, parseLocationLink('https://www.google.com/maps/@-31.62,-63.41,15z').value.longitude], [-31.62, -63.41]))
check('Google Maps con ?q=lat,lng', same([parseLocationLink('https://maps.google.com/?q=-31.62,-63.41').value.latitude, parseLocationLink('https://maps.google.com/?q=-31.62,-63.41').value.longitude], [-31.62, -63.41]))
const apple = parseLocationLink('https://maps.apple.com/?ll=-31.62,-63.41&q=Cuartel')
check('Apple Maps: ll', apple?.ok && apple.value.provider === 'apple' && apple.value.providerLabel === 'Apple Maps' && apple.value.latitude === -31.62 && apple.value.longitude === -63.41)
const waze = parseLocationLink('https://waze.com/ul?ll=-31.62,-63.41&navigate=yes')
check('Waze: ll', waze?.ok && waze.value.provider === 'waze' && waze.value.latitude === -31.62)
check('Waze: ul.waze.com con to=ll.', parseLocationLink('https://ul.waze.com/ul?to=ll.-31.62,-63.41')?.value?.latitude === -31.62)
const short = parseLocationLink('https://maps.app.goo.gl/AbCdEf123')
check('enlace corto de Google: se guarda tal cual, sin coordenadas (no se puede resolver desde el navegador)', short?.ok && short.value.provider === 'google' && short.value.latitude === null && short.value.longitude === null && short.value.url === 'https://maps.app.goo.gl/AbCdEf123')
check('otro mapa cualquiera: se acepta y se llama "el mapa"', parseLocationLink('https://mapa.ejemplo.gob.ar/punto/12')?.value?.providerLabel === 'el mapa')
check('sin esquema: se completa con https://', parseLocationLink('maps.app.goo.gl/AbCdEf123')?.value?.url === 'https://maps.app.goo.gl/AbCdEf123')
for (const [label, text] of [['javascript:', 'javascript:alert(1)'], ['data:', 'data:text/html,<b>x</b>'], ['ftp', 'ftp://maps.ejemplo.org/x'], ['con espacios', 'https://maps.google.com/ mi casa'], ['sin punto en el dominio', 'https://localhost/x'], ['texto suelto', 'cerca de la plaza'], ['demasiado largo', `https://maps.example.org/${'a'.repeat(LOCATION_URL_MAX)}`]]) {
  check(`se rechaza un enlace: ${label}`, parseLocationLink(text)?.ok === false, JSON.stringify(parseLocationLink(text)))
}
check('coordenadas fuera de rango o (0,0): no se toman', coordinatesFromUrl(new URL('https://maps.google.com/?q=95,-63.41')) === null && coordinatesFromUrl(new URL('https://maps.google.com/?q=0,0')) === null && coordinatesFromUrl(new URL('https://maps.google.com/?q=-31.62,-190')) === null)
check('un enlace sin coordenadas no inventa ninguna', coordinatesFromUrl(new URL('https://www.google.com/maps/place/Cuartel+Central')) === null)
check('safeLocationLink solo devuelve http(s) revisado', safeLocationLink('javascript:alert(1)') === null && safeLocationLink('https://maps.apple.com/?ll=-31.62,-63.41')?.provider === 'apple')
check('el botón de ubicación usa el enlace guardado; si no hay, las coordenadas viejas; si no hay nada, no hay botón', locationTarget('https://waze.com/ul?ll=1,2', null, null)?.label === 'Waze'
  && /google\.com\/maps/.test(locationTarget(null, -31.62, -63.41)?.href ?? '') && locationTarget(null, null, null) === null && locationTarget('javascript:alert(1)', null, null) === null)

// ------------------------------------------------------------------ 2. Simulacro rápido
const D = drill.DRILL_DEFAULTS
check('el escenario predefinido es el pedido: IIFF, Villa del Rosario y el título acordado', D.type === 'IIFF' && D.locality === 'Villa del Rosario' && D.title === 'Simulacro de convocatoria regional' && D.locationUrl === '')
check('el mensaje predefinido deja claro que es un ejercicio', /ejercicio/i.test(D.message) && /no se debe movilizar/i.test(D.message))
check('los datos predefinidos no se comparten por referencia (editar uno no cambia los demás)', (() => { const a = drill.defaultDrillScenario(); a.title = 'Otro'; return drill.defaultDrillScenario().title === 'Simulacro de convocatoria regional' && D.title === 'Simulacro de convocatoria regional' })())
check('el escenario predefinido es válido', drill.drillScenarioProblem(drill.defaultDrillScenario()) === null)
check('se avisa lo que falta o está mal', drill.drillScenarioProblem({ ...D, title: ' ' }) !== null && drill.drillScenarioProblem({ ...D, message: '' }) !== null && drill.drillScenarioProblem({ ...D, locationUrl: 'texto suelto' }) !== null && drill.drillScenarioProblem({ ...D, message: 'x'.repeat(901) }) !== null)
check('el título del aviso sale de título + tipo + localidad', drill.drillHeadline(D) === 'Simulacro de convocatoria regional — IIFF en Villa del Rosario' && drill.drillHeadline({ ...D, type: '', locality: '' }) === 'Simulacro de convocatoria regional')
const stations = [{ station_id: 's1', level: 'roja', all_members: true }]
const p = drill.buildDrillPayload(D, stations)
check('lo que se manda a la base: simulacro, sin ubicación, con la localidad de referencia y el cuartel de origen', p.kind === 'simulacro' && p.requesting_station_name === 'Coordinación Regional' && p.requesting_station_id === null
  && p.reference_point === 'Villa del Rosario' && p.latitude === null && p.longitude === null && p.location_url === undefined && p.description === drill.drillHeadline(D) && p.collaboration_needed === D.message.trim() && same(p.stations, stations))
const withLink = drill.buildDrillPayload({ ...D, locationUrl: 'https://maps.apple.com/?ll=-31.62,-63.41' }, stations)
check('si el simulacro lleva un enlace con coordenadas, se guardan por dentro', withLink.location_url === 'https://maps.apple.com/?ll=-31.62,-63.41' && withLink.latitude === -31.62 && withLink.longitude === -63.41)
check('un simulacro rápido nunca sale como real', ['amarilla', 'roja'].every((level) => drill.buildDrillPayload(D, [{ station_id: 's', level }]).kind === 'simulacro'))

// ------------------------------------------------------------------ 3. Apertura de un aviso del sistema
const ORIGIN = 'https://siger-4.vercel.app'
check('el destino del aviso es la convocatoria (con el cuartel)', open.resolveOpenPath('/alertas-regionales/abc?cuartel=def', ORIGIN) === '/alertas-regionales/abc?cuartel=def')
check('una dirección completa del mismo sitio se reduce a su ruta', open.resolveOpenPath(`${ORIGIN}/alertas-regionales/abc`, ORIGIN) === '/alertas-regionales/abc')
for (const bad of ['https://sitio-ajeno.example/x', '//sitio-ajeno.example/x', '/\\sitio-ajeno.example', 'javascript:alert(1)', '', '   ', null, undefined, 123, '/login', `/${'a'.repeat(600)}`, '/ruta\u0000con-control']) {
  check(`un destino no válido cae en /notificaciones: ${JSON.stringify(String(bad)).slice(0, 40)}`, open.resolveOpenPath(bad, ORIGIN) === '/notificaciones', open.resolveOpenPath(bad, ORIGIN))
}
check('el ingreso solo vuelve a rutas internas (nunca a /login ni a otro sitio)', open.internalPath('/alertas-regionales/abc', ORIGIN) === '/alertas-regionales/abc' && open.internalPath('/login', ORIGIN) === null && open.internalPath('https://otro.example/x', ORIGIN) === null && open.internalPath(undefined, ORIGIN) === null)
const w = (url, extra = {}) => ({ url, focused: false, visibilityState: 'hidden', ...extra })
check('se lleva a la persona a la ventana que tiene el foco', open.pickWindow([w(`${ORIGIN}/a`), w(`${ORIGIN}/b`, { focused: true }), w(`${ORIGIN}/c`)], ORIGIN)?.url === `${ORIGIN}/b`)
check('si ninguna tiene el foco, a la que está a la vista', open.pickWindow([w(`${ORIGIN}/a`), w(`${ORIGIN}/b`, { visibilityState: 'visible' })], ORIGIN)?.url === `${ORIGIN}/b`)
check('si todas están ocultas, a la primera; sin ventanas, a ninguna (se abre una nueva)', open.pickWindow([w(`${ORIGIN}/a`), w(`${ORIGIN}/b`)], ORIGIN)?.url === `${ORIGIN}/a` && open.pickWindow([], ORIGIN) === null)
check('una ventana de otro sitio nunca se usa', open.pickWindow([w('https://otro.example/x', { focused: true })], ORIGIN) === null)

// ------------------------------------------------------------------ 4. Avisos viejos en la barra del sistema
const pending = new Set(['st-1'])
const note = (station, over = {}) => ({ alert_station_id: station, alert_kind: 'emision', require_interaction: true, ...over })
check('un aviso urgente de un cuartel que ya no está pendiente se cierra', stale.isStaleAlertNotification(note('st-9'), pending) === true)
check('un aviso urgente de un cuartel que sigue pendiente se conserva', stale.isStaleAlertNotification(note('st-1'), pending) === false)
check('los avisos de la Coordinación no se tocan (sin respuesta, movilización, retorno)', ['sin_respuesta', 'movilizacion', 'retorno'].every((kind) => stale.isStaleAlertNotification(note('st-9', { alert_kind: kind }), pending) === false))
check('un aviso informativo (sin pedir interacción) o sin datos no se toca', stale.isStaleAlertNotification(note('st-9', { require_interaction: false }), pending) === false && stale.isStaleAlertNotification(null, pending) === false && stale.isStaleAlertNotification({}, pending) === false && stale.isStaleAlertNotification({ alert_station_id: 5 }, pending) === false)

// ------------------------------------------------------------------ 5. Tocar un aviso (con ventanas simuladas)
// Cada ventana simulada responde (o falla) como puede hacerlo la plataforma real: la aplicación abierta confirma por el canal que
// recibe, una versión vieja no responde, focus() o navigate() pueden negarse y openWindow() puede no estar permitido.
const calls = []
function fakeWindow(name, { url = `${ORIGIN}/panel`, focused = false, visibilityState = 'visible', answers = true, focusFails = false, navigateFails = false } = {}) {
  return {
    name, url, focused, visibilityState,
    focus: async () => { calls.push(`${name}:focus`); if (focusFails) throw new Error('focus negado') },
    navigate: async (to) => { calls.push(`${name}:navigate:${to}`); if (navigateFails) throw new Error('navigate negado') },
    postMessage: (message, transfer) => {
      calls.push(`${name}:post:${message.type}:${message.url}`)
      if (answers && transfer?.[0]) setTimeout(() => transfer[0].postMessage({ ok: true }), 5)
    },
  }
}
async function tap(raw, windows, { openFails = false, matchFails = false } = {}) {
  calls.length = 0
  const outcome = await open.openNotificationTarget(raw, {
    origin: ORIGIN,
    ackTimeoutMs: 80,
    matchWindows: async () => { if (matchFails) throw new Error('sin lista'); return windows },
    openWindow: async (to) => { calls.push(`open:${to}`); if (openFails) throw new Error('no permitido') },
  })
  return { outcome, calls: [...calls] }
}
const ALERT = '/alertas-regionales/abc?cuartel=def'
let r = await tap(ALERT, [fakeWindow('A')])
check('aplicación abierta y al día: se la lleva a la convocatoria por su router, sin recargar', r.outcome === 'posted' && same(r.calls, ['A:focus', `A:post:siger-open-url:${ALERT}`]), JSON.stringify(r))
r = await tap(ALERT, [fakeWindow('A', { answers: false })])
check('aplicación abierta pero de una versión que no entiende el pedido: se recarga esa ventana en el destino', r.outcome === 'navigated' && r.calls.at(-1) === `A:navigate:${ALERT}`, JSON.stringify(r))
r = await tap(ALERT, [fakeWindow('A', { answers: false, navigateFails: true })])
check('si la plataforma niega navigate(), se abre una ventana nueva en la convocatoria', r.outcome === 'opened' && r.calls.at(-1) === `open:${ALERT}`, JSON.stringify(r))
r = await tap(ALERT, [fakeWindow('A', { focusFails: true })])
check('si la plataforma niega focus(), igual se lleva a la persona a la convocatoria', r.outcome === 'posted', JSON.stringify(r))
r = await tap(ALERT, [])
check('aplicación cerrada: se abre una ventana nueva DIRECTO en la convocatoria (nunca en el Inicio)', r.outcome === 'opened' && same(r.calls, [`open:${ALERT}`]), JSON.stringify(r))
r = await tap(ALERT, [], { matchFails: true })
check('si ni siquiera se puede listar las ventanas, se abre una nueva', r.outcome === 'opened')
r = await tap(ALERT, [], { openFails: true })
check('si no se permite abrir ventanas, no se rompe (el sistema ya trajo la aplicación al frente)', r.outcome === 'none')
r = await tap(ALERT, [fakeWindow('A', { visibilityState: 'hidden' }), fakeWindow('B', { focused: true })])
check('con varias ventanas, se usa la que la persona está mirando', r.calls[0] === 'B:focus' && r.outcome === 'posted', JSON.stringify(r))
r = await tap('https://sitio-ajeno.example/phishing', [fakeWindow('A')])
check('un aviso con un destino ajeno nunca saca a la persona de SIGER4', r.outcome === 'posted' && r.calls.at(-1) === 'A:post:siger-open-url:/notificaciones', JSON.stringify(r))
r = await tap(undefined, [])
check('un aviso sin destino abre las notificaciones', r.calls[0] === 'open:/notificaciones')
r = await tap(ALERT, [fakeWindow('X', { url: 'https://otro.example/x', focused: true })])
check('una ventana de otro sitio nunca recibe el pedido', r.outcome === 'opened' && !r.calls.some((c) => c.startsWith('X:')), JSON.stringify(r))

// El service worker real: lo que arma al mostrar el aviso y que usa esta misma función (no se vuelve a escribir el toque ahí).
const swSource = readFileSync(new URL('../../../frontend/src/sw.ts', import.meta.url), 'utf8')
check('el service worker usa la lógica probada y ya no navega con la dirección tal cual viene', /openNotificationTarget\(/.test(swSource) && !/\.navigate\(/.test(swSource) && /resolveOpenPath\(url, self\.location\.origin\)/.test(swSource))
check('el aviso lleva hora, idioma y los identificadores que usa la aplicación', /timestamp: Date\.now\(\)/.test(swSource) && /lang: 'es-AR'/.test(swSource) && /alert_station_id:/.test(swSource) && /alert_kind:/.test(swSource) && /require_interaction:/.test(swSource))
check('no se ofrecen botones de acción dentro del aviso (confirmar exige una sesión que el service worker no debe guardar)', !/actions:\s*\[/.test(swSource))

// ------------------------------------------------------------------ 6. Puerta global: qué alerta se muestra y cuándo
const gate = await lib('alertGate')
const alertItem = (over) => ({ alert_id: 'a1', alert_station_id: 's1', code: 'AR-2026-0001', kind: 'real', alert_status: 'activa', station_name: 'Central', level: 'amarilla', state: 'pendiente', direct_red: false, description: 'x', collaboration_needed: null, requesting_station_name: null, reference_point: null, location_url: null, latitude: null, longitude: null, general_instructions: null, red_instructions: null, level_since: '2026-01-01T10:00:00Z', issued_at: '2026-01-01T10:00:00Z', responsible_name: null, sheet_status: 'sin_ficha', lifted_at: null, lifted_level: null, needs_confirmation: true, needs_return: false, ...over })
const gateCtx = (over = {}) => ({ pathname: '/panel', snoozed: {}, now: 1_000_000, confirmed: new Set(), opened: null, ...over })
const ids = (queue) => queue.map((i) => i.alert_station_id).join(',')
const yellowReal = alertItem({ alert_station_id: 'yr', alert_id: 'ayr' })
const redReal = alertItem({ alert_station_id: 'rr', alert_id: 'arr', level: 'roja' })
const redDrill = alertItem({ alert_station_id: 'rd', alert_id: 'ard', level: 'roja', kind: 'simulacro' })
const yellowDrill = alertItem({ alert_station_id: 'yd', alert_id: 'ayd', kind: 'simulacro' })
const moving = alertItem({ alert_station_id: 'mv', alert_id: 'amv', level: 'roja', state: 'desplazandose', needs_confirmation: false, needs_return: true, lifted_at: '2026-01-01T11:00:00Z' })
check('puerta: la roja va antes que la amarilla', ids(gate.buildGateQueue([yellowReal, redReal], gateCtx())) === 'rr,yr')
check('puerta: a igual nivel, la convocatoria real va antes que el simulacro', ids(gate.buildGateQueue([redDrill, redReal], gateCtx())) === 'rr,rd' && ids(gate.buildGateQueue([yellowDrill, yellowReal], gateCtx())) === 'yr,yd')
check('puerta: una roja de simulacro va antes que una amarilla real (primero el nivel, después el tipo)', ids(gate.buildGateQueue([yellowReal, redDrill], gateCtx())) === 'rd,yr')
check('puerta: el retorno de una unidad en movimiento va entre la roja y la amarilla', ids(gate.buildGateQueue([yellowReal, moving, redReal], gateCtx())) === 'rr,mv,yr')
check('puerta: a igual nivel y tipo, la que lleva más tiempo esperando va primero', ids(gate.buildGateQueue([alertItem({ alert_station_id: 'n', level_since: '2026-01-01T12:00:00Z' }), alertItem({ alert_station_id: 'o', level_since: '2026-01-01T09:00:00Z' })], gateCtx())) === 'o,n')
check('puerta: no se reordena el arreglo de origen', (() => { const src = [yellowReal, redReal]; gate.buildGateQueue(src, gateCtx()); return src[0] === yellowReal })())
check('puerta: lo que no pide nada (confirmado, levantado) no se muestra', ids(gate.buildGateQueue([alertItem({ needs_confirmation: false, needs_return: false })], gateCtx())) === '')
check('puerta: lo confirmado desde esta pantalla se oculta enseguida, el retorno no', ids(gate.buildGateQueue([redReal, moving], gateCtx({ confirmed: new Set(['rr', 'mv']) }))) === 'mv')
check('puerta: una amarilla pospuesta no se muestra hasta que vence', ids(gate.buildGateQueue([yellowReal], gateCtx({ snoozed: { yr: 1_060_000 } }))) === '' && ids(gate.buildGateQueue([yellowReal], gateCtx({ snoozed: { yr: 999_000 } }))) === 'yr')
check('puerta: una roja sin confirmar nunca se pospone', ids(gate.buildGateQueue([redReal], gateCtx({ snoozed: { rr: 9_000_000 } }))) === 'rr' && gate.canSnooze(redReal) === false && gate.canSnooze(yellowReal) === true && gate.canSnooze(moving) === false)
check('puerta: entrar a la convocatoria por otro camino (aviso del sistema, enlace) NO la exime', ids(gate.buildGateQueue([redReal], gateCtx({ pathname: '/alertas-regionales/arr', opened: null }))) === 'rr')
check('puerta: si la persona abrió esa convocatoria desde la pantalla de alerta, dentro de ella no se superpone nada', ids(gate.buildGateQueue([redReal], gateCtx({ pathname: '/alertas-regionales/arr', opened: 'arr' }))) === '' && ids(gate.buildGateQueue([redReal], gateCtx({ pathname: '/alertas-regionales/arr/informe', opened: 'arr' }))) === '')
check('puerta: abrir una convocatoria no exime a otra, ni a la misma fuera de ella', ids(gate.buildGateQueue([redReal, yellowReal], gateCtx({ pathname: '/alertas-regionales/arr', opened: 'arr' }))) === 'yr' && ids(gate.buildGateQueue([redReal], gateCtx({ pathname: '/panel', opened: 'arr' }))) === 'rr')
check('puerta: un identificador que empieza igual no confunde la ruta', gate.isOnOwnAlertRoute('/alertas-regionales/a10', 'a1') === false && gate.isOnOwnAlertRoute('/alertas-regionales/a1', 'a1') === true && gate.isOnOwnAlertRoute('/alertas-regionales/a1/informe', 'a1') === true && gate.isOnOwnAlertRoute('/alertas-regionales', 'a1') === false)
const queue = gate.buildGateQueue([yellowReal, redReal, redDrill], gateCtx())
check('puerta: se muestra la elegida si sigue en la cola, si no la más urgente, y nada si no queda ninguna', gate.pickCurrent(queue, 'yr')?.alert_station_id === 'yr' && gate.pickCurrent(queue, 'no-existe')?.alert_station_id === 'rr' && gate.pickCurrent(queue, null)?.alert_station_id === 'rr' && gate.pickCurrent([], 'yr') === null)
check('puerta: el sonido local sigue al nivel (roja, amarilla; el retorno suena como amarilla)', gate.soundLevelOf(redReal) === 'roja' && gate.soundLevelOf(yellowReal) === 'amarilla' && gate.soundLevelOf(moving) === 'amarilla' && gate.soundLevelOf(null) === null)
check('puerta: el tono visual sigue al nivel', gate.toneOf(redReal) === 'red' && gate.toneOf(yellowReal) === 'yellow' && gate.toneOf(moving) === 'return')
check('puerta: la línea de conexión dice qué tan fresco es lo que se ve', gate.freshnessLabel('ok', 1_000_000, 1_001_000) === 'Conectado · actualizado recién' && gate.freshnessLabel('ok', 1_000_000, 1_090_000) === 'Conectado · actualizado hace 1 min' && gate.freshnessLabel('ok', 1_000_000, 1_012_000) === 'Conectado · actualizado hace 12 s'
  && /inestable/.test(gate.freshnessLabel('degraded', 1_000_000, 1_012_000)) && gate.freshnessLabel('offline', 1_000_000, 1_012_000) === 'Sin conexión' && gate.freshnessLabel('ok', null, 5) === 'Actualizando…')

// ------------------------------------------------------------------ 7. Notificación del sistema: lo que arma el servidor y lo que hace el service worker
const payloadLib = await import('../../../backend/supabase/functions/_shared/regionalAlertPayload.ts')
const attempt = (over = {}, alertOver = {}, stationOver = {}) => ({ attempt_id: 'x', ack_token: 'tok-secreto-123', kind: 'emision', level: 'roja', notice_round: 1, tries: 1, profile_id: 'p', alert_id: 'al1', alert_station_id: 'st1',
  alert: { code: 'AR-2026-0007', kind: 'real', status: 'activa', description: 'Incendio forestal con frente activo', collaboration_needed: null, requesting_station_name: 'Norte', reference_point: 'Camino rural km 14', location_url: null, general_instructions: null, ...alertOver },
  station: { name: 'Central', level: 'roja', state: 'pendiente', red_instructions: null, red_reference_point: null, red_location_url: null, responsible_name: null, moving: false, direct_red: false, ...stationOver }, ...over })
const titleOf = (level, kind) => payloadLib.buildAlertPush(attempt({ level }, { kind }), null).payload.title
check('aviso: los títulos son cortos y reconocibles (ALERTA ROJA, ALERTA AMARILLA, SIMULACRO · …)', titleOf('roja', 'real') === 'ALERTA ROJA' && titleOf('amarilla', 'real') === 'ALERTA AMARILLA' && titleOf('roja', 'simulacro') === 'SIMULACRO · ALERTA ROJA' && titleOf('amarilla', 'simulacro') === 'SIMULACRO · ALERTA AMARILLA')
const urgent = ['emision', 'repeticion', 'escalada', 'receptor_agregado', 'actualizacion'].flatMap((kind) => ['roja', 'amarilla'].flatMap((level) => [false, true].map((drillOn) => payloadLib.buildAlertPush(attempt({ kind, level }, { kind: drillOn ? 'simulacro' : 'real' }), 'https://x.supabase.co/functions/v1/ack').payload)))
check('aviso: ningún título lleva el código interno de la convocatoria y todos entran en la barra del teléfono', urgent.every((p) => !/AR-\d|SM-\d|\d{4}-\d{4}/.test(p.title) && p.title.length <= 48))
check('aviso: los urgentes piden interacción, no son silenciosos, vuelven a sonar al reemplazar y llevan vibración', urgent.every((p) => p.require_interaction === true && p.silent === false && p.renotify === true && p.vibrate.length >= 3))
check('aviso: un simulacro lo dice en el título y en el texto', urgent.filter((p) => p.drill).every((p) => /^SIMULACRO · /.test(p.title) && p.body.startsWith('SIMULACRO — NO MOVILIZAR RECURSOS')) && urgent.filter((p) => !p.drill).every((p) => !/SIMULACRO/.test(p.title + p.body)))
check('aviso: el tag es estable por convocatoria y cuartel (la repetición reemplaza, no apila) y distinto entre cuarteles', payloadLib.buildAlertPush(attempt({ kind: 'emision' }), null).payload.tag === payloadLib.buildAlertPush(attempt({ kind: 'repeticion' }), null).payload.tag
  && payloadLib.buildAlertPush(attempt({ alert_station_id: 'st2' }), null).payload.tag !== payloadLib.buildAlertPush(attempt(), null).payload.tag)
check('aviso: toca y abre directo la convocatoria del cuartel, sin datos de personas en el destino', urgent.every((p) => p.url === '/alertas-regionales/al1?cuartel=st1'))
check('aviso: la confirmación informativa es silenciosa y se cierra sola; la vibración solo viaja en los que no son silenciosos', (() => { const c = payloadLib.buildAlertPush(attempt({ kind: 'confirmada' }), null).payload; return c.silent === true && c.close_after_ms > 0 && c.require_interaction === false })())
check('aviso: no se mandan botones de acción ni la clave de confirmación ni direcciones dentro del texto', urgent.every((p) => !('actions' in p) && p.ack_token === 'tok-secreto-123' && !p.title.includes(p.ack_token) && !p.body.includes(p.ack_token) && !/https?:\/\//.test(p.title + p.body)))
check('service worker: el aviso se muestra SIEMPRE, esté la aplicación a la vista o no (no se condiciona a la visibilidad ni al foco)', !/visibilityState|\.focused|client\.visible|\.visible\b/.test(swSource.split("addEventListener('push'")[1]?.split("addEventListener('notificationclick'")[0] ?? ''))
check('service worker: los avisos de alerta llevan silent:false explícito (se respeta el canal del aparato) y vibración propia', /alertOptions\.silent = false/.test(swSource) && /alertOptions\.vibrate = /.test(swSource) && /alertOptions\.requireInteraction = payload\.require_interaction === true/.test(swSource))
check('service worker: icono institucional, insignia monocromática, tag, hora y datos mínimos para resolver la convocatoria', /icon: '\/icons\/push-informatica-512\.png'/.test(swSource) && /badge: '\/icons\/push-badge-192\.png'/.test(swSource) && /\n\s+tag: tag,/.test(swSource) && /alert_id: isRegionalAlert/.test(swSource) && /alert_station_id: isRegionalAlert/.test(swSource))
check('service worker: avisa a las ventanas abiertas (la aplicación abre sola la pantalla operativa) con identificadores, no con texto', /type: 'regional-alert-push'/.test(swSource) && /alert_station_id: payload\.alert_station_id \?\? null/.test(swSource) && !/postMessage\(\{[^}]*(body|title)/.test(swSource))
const providerSource = readFileSync(new URL('../../../frontend/src/components/regionalAlerts/RegionalAlertsProvider.tsx', import.meta.url), 'utf8')
check('proveedor: escucha el aviso del sistema, el toque sobre el aviso y la recuperación de la sesión, la red y la visibilidad', /'regional-alert-push'/.test(providerSource) && /'regional-alert-open'/.test(providerSource) && /OPEN_URL_MESSAGE/.test(providerSource) && /onAuthStateChange/.test(providerSource) && /'visibilitychange'/.test(providerSource) && /'pageshow'/.test(providerSource) && /'online'/.test(providerSource) && /'focus'/.test(providerSource))
check('proveedor: una consulta colgada no bloquea a las demás y el tiempo real se vuelve a suscribir', /STALE_URGENT_MS/.test(providerSource) && /watchdog/.test(providerSource) && /REALTIME_BACKOFF_MS/.test(providerSource) && /setRealtimeEpoch/.test(providerSource))
const gateSource = readFileSync(new URL('../../../frontend/src/components/regionalAlerts/RegionalAlertGate.tsx', import.meta.url), 'utf8')
const appSource = readFileSync(new URL('../../../frontend/src/App.tsx', import.meta.url), 'utf8')
check('puerta: hay una sola, montada una vez en la raíz de la aplicación', (appSource.match(/<RegionalAlertGate \/>/g) ?? []).length === 1 && !/RegionalAlertGate/.test(readFileSync(new URL('../../../frontend/src/pages/PanelPage.tsx', import.meta.url), 'utf8')) && !/RegionalAlertGate/.test(readFileSync(new URL('../../../frontend/src/components/layout/AppHeader.tsx', import.meta.url), 'utf8')))
check('puerta: no depende de la campanita ni del Inicio (no importa el encabezado, el Inicio ni la bandeja de notificaciones)', !/AppHeader|PanelPage|NotificacionesPage|lib\/api\/notifications|fetchUnreadNotificationCount|NOTIFICATIONS_CHANGED_EVENT/.test(gateSource))
const receptionSource = readFileSync(new URL('../../../frontend/src/components/regionalAlerts/AlertReceptionCard.tsx', import.meta.url), 'utf8')
const settingsSource = readFileSync(new URL('../../../frontend/src/pages/AjustesPage.tsx', import.meta.url), 'utf8')
check('Mi perfil y ajustes: diagnóstico de recepción (permiso, suscripción, última actualización, última notificación, sonido) montado una vez', (settingsSource.match(/<AlertReceptionCard \/>/g) ?? []).length === 1
  && ['Permiso de notificaciones', 'Avisos con la aplicación cerrada', 'Estado de las alertas en esta pantalla', 'Última notificación recibida', 'Sonido dentro de la aplicación'].every((label) => receptionSource.includes(label)))
check('Mi perfil y ajustes: explica lo que depende del teléfono y no promete cambiar el volumen ni saltear "No molestar"', /SIGER4 no puede<\/strong> cambiar el volumen, saltear el modo silencio o «No molestar»/.test(receptionSource) && !/(subimos|cambiamos|ajustamos) el volumen/i.test(receptionSource))

// ------------------------------------------------------------------ 8. Diagnóstico de recepción, consultas con tiempo límite y versión del aparato (v1.24.0)
const dg = await lib('alertDiagnostics')
const swu = await lib('swUpdate')
const item = (over = {}) => ({ level: 'roja', needs_confirmation: true, needs_return: false, alert_id: 'a1', alert_station_id: 's1', ...over })
const decide = (over = {}) => dg.describeGateDecision({ attention: [], queue: [], current: null, snoozed: {}, confirmed: new Set(), opened: null, now: 1_000_000, ...over })
check('motivo: sin alertas pendientes lo dice', /Sin alertas pendientes/.test(decide()))
check('motivo: una roja sin confirmar se muestra y lo dice', /^Mostrada: roja sin confirmar$/.test(decide({ attention: [item()], queue: [item()], current: item() })))
check('motivo: con varias en espera dice cuántas', /\(3 en espera\)/.test(decide({ attention: [item(), item({ alert_station_id: 's2' }), item({ alert_station_id: 's3' })], queue: [item(), item({ alert_station_id: 's2' }), item({ alert_station_id: 's3' })], current: item() })))
check('motivo: un retorno por confirmar se distingue de una alerta', /retorno por confirmar/.test(decide({ attention: [item({ needs_confirmation: false, needs_return: true })], queue: [item({ needs_confirmation: false, needs_return: true })], current: item({ needs_confirmation: false, needs_return: true }) })))
check('motivo: una amarilla pospuesta se descarta con su razón (y sin segundos que cambien cada vez)', decide({ attention: [item({ level: 'amarilla' })], snoozed: { s1: 1_030_000 } }) === decide({ attention: [item({ level: 'amarilla' })], snoozed: { s1: 1_059_000 } }) && /No mostrada: pospuesta por un minuto/.test(decide({ attention: [item({ level: 'amarilla' })], snoozed: { s1: 1_030_000 } })))
check('motivo: lo confirmado desde la pantalla y la convocatoria abierta desde la alerta se explican', /ya confirmada desde esta pantalla/.test(decide({ attention: [item()], confirmed: new Set(['s1']) })) && /convocatoria abierta desde la pantalla de alerta/.test(decide({ attention: [item()], opened: 'a1' })))
check('el texto de un error no lleva más de 80 caracteres de mensaje ni datos del objeto', dg.shortErrorText({ code: 'PGRST202', message: 'x'.repeat(500), secret: 'no-debe-salir' }).length <= 'PGRST202: '.length + 80 && !/no-debe-salir/.test(dg.shortErrorText({ code: 'PGRST202', message: 'm', secret: 'no-debe-salir' })) && dg.shortErrorText(null) === 'Error')
dg.resetDiagnostics()
dg.diag.queryStarted()
dg.diag.querySucceeded({ reason: 'sw-push', ms: 312.6, pending: 2, at: 5000 })
dg.diag.queryFailed({ name: 'AlertRequestTimeout', message: 'La consulta tardó demasiado y se cortó.' }, true, 6000)
dg.diag.querySuperseded()
dg.diag.swMessage('regional-alert-push', 7000)
dg.diag.decision('Mostrada: roja sin confirmar', 8000)
dg.diag.decision('Mostrada: roja sin confirmar', 9000)
const snap = dg.getDiagnostics()
check('diagnóstico: cuenta consultas, fallas, cortes por tiempo y descartes, y guarda la última', snap.queries === 1 && snap.failures === 1 && snap.timeouts === 1 && snap.superseded === 1 && snap.lastQueryAt === 5000 && snap.lastQueryReason === 'sw-push' && snap.lastQueryMs === 313 && snap.pendingCount === 2 && snap.lastSwMessage?.type === 'regional-alert-push')
check('diagnóstico: repetir el mismo motivo no lo reescribe (la puerta se evalúa cada segundo)', snap.lastDecision?.at === 8000)
let notified = 0
const stop = dg.subscribeDiagnostics(() => { notified += 1 })
dg.diag.swMessage('siger-open-url', 9500)
stop()
dg.diag.swMessage('siger-open-url', 9600)
check('diagnóstico: avisa a quien lo mira y deja de avisar al soltarse', notified === 1)
dg.resetDiagnostics()
check('diagnóstico: se reinicia al abrir SIGER4', dg.getDiagnostics().queries === 0 && dg.getDiagnostics().lastError === null)
check('versión: igual a la publicada → ok; distinta → pide actualizar; sin respuesta no alarma', dg.describeVersion('1.24.0', { version: '1.24.0', commit: 'abc' }).ok && !dg.describeVersion('1.23.0', { version: '1.24.0', commit: 'abc' }).ok && /actualizalo/.test(dg.describeVersion('1.23.0', { version: '1.24.0', commit: 'abc' }).text) && dg.describeVersion('1.24.0', 'error').ok && dg.describeVersion('1.24.0', null).ok)
check('service worker: sin soporte, sin activar, sin controlar, con versión esperando y en orden se distinguen', !dg.describeWorker({ supported: false, controlled: false, active: false, waiting: false, installing: false }).ok
  && !dg.describeWorker({ supported: true, controlled: false, active: false, waiting: false, installing: true }).ok && !dg.describeWorker({ supported: true, controlled: false, active: true, waiting: false, installing: false }).ok
  && /Actualizar ahora/.test(dg.describeWorker({ supported: true, controlled: true, active: true, waiting: true, installing: false }).text) && dg.describeWorker({ supported: true, controlled: true, active: true, waiting: false, installing: false }).ok)

// Versión nueva del service worker: cuándo se activa sola y cuándo se revisa
const NOW = 1_800_000_000_000
check('actualización: una versión que ya esperaba al abrir SIGER4, sin que se haya tocado nada, se activa en el arranque', swu.shouldAutoApplyUpdate({ uptimeMs: 1500, interacted: false, lastAutoApplyAt: 0, now: NOW }))
check('actualización: nunca se activa sola después del arranque (con SIGER4 en uso, al volver de segundo plano)', !swu.shouldAutoApplyUpdate({ uptimeMs: swu.COLD_START_MS + 1, interacted: false, lastAutoApplyAt: 0, now: NOW }) && !swu.shouldAutoApplyUpdate({ uptimeMs: 3_600_000, interacted: false, lastAutoApplyAt: 0, now: NOW }))
check('actualización: si la persona ya tocó o tecleó algo, no se recarga (puede haber algo a medio escribir)', !swu.shouldAutoApplyUpdate({ uptimeMs: 800, interacted: true, lastAutoApplyAt: 0, now: NOW }))
check('actualización: con una alerta que atender a la vista no se activa sola (la recarga pisaría el aviso)', !swu.shouldAutoApplyUpdate({ uptimeMs: 800, interacted: false, lastAutoApplyAt: 0, now: NOW, held: true }) && swu.shouldAutoApplyUpdate({ uptimeMs: 800, interacted: false, lastAutoApplyAt: 0, now: NOW, held: false }))
check('actualización: la activación automática espera a la primera consulta de alertas y se decide de nuevo', swu.AUTO_APPLY_GRACE_MS >= 1500 && swu.AUTO_APPLY_GRACE_MS + 2000 < swu.COLD_START_MS && /holdSwAutoApply/.test(readFileSync(new URL('../../../frontend/src/components/regionalAlerts/RegionalAlertGate.tsx', import.meta.url), 'utf8')))
check('actualización: no entra en bucle (no se repite antes de dos minutos) y se permite pasado ese tiempo', !swu.shouldAutoApplyUpdate({ uptimeMs: 500, interacted: false, lastAutoApplyAt: NOW - 30_000, now: NOW }) && swu.shouldAutoApplyUpdate({ uptimeMs: 500, interacted: false, lastAutoApplyAt: NOW - swu.AUTO_APPLY_GAP_MS - 1, now: NOW }))
check('revisión de versión: al volver a la aplicación, una vez por minuto, y nunca sin red o con la pantalla oculta', swu.shouldCheckForUpdate({ now: NOW, lastCheckAt: 0, visible: true, online: true }) && !swu.shouldCheckForUpdate({ now: NOW, lastCheckAt: NOW - 20_000, visible: true, online: true })
  && swu.shouldCheckForUpdate({ now: NOW, lastCheckAt: NOW - swu.UPDATE_CHECK_GAP_MS, visible: true, online: true }) && !swu.shouldCheckForUpdate({ now: NOW, lastCheckAt: 0, visible: false, online: true }) && !swu.shouldCheckForUpdate({ now: NOW, lastCheckAt: 0, visible: true, online: false }))
let updates = 0
swu.setSwRegistration({ update: async () => { updates += 1 } })
await swu.checkForSwUpdate()
await swu.checkForSwUpdate()
check('revisión de versión: pide la actualización al navegador una sola vez dentro del minuto, y siempre si se fuerza', updates === 1)
await swu.checkForSwUpdate(true)
check('revisión de versión: «Buscar versión nueva» fuerza la revisión', updates === 2)
swu.setSwRegistration({ update: async () => { throw new Error('sin red') } })
let checkFailed = false
try { await swu.checkForSwUpdate(true) } catch { checkFailed = true }
check('revisión de versión: sin red o con el servidor caído no rompe nada', !checkFailed)
swu.setSwRegistration(undefined)

const apiSource = readFileSync(new URL('../../../frontend/src/lib/api/regionalAlerts.ts', import.meta.url), 'utf8')
check('lecturas de alertas: tienen tiempo límite (se cortan) y las escrituras no (una escritura cortada a mitad no se sabría si llegó)', /ALERT_READ_TIMEOUT_MS = 15_000/.test(apiSource) && /\.abortSignal\(controller\.signal\)/.test(apiSource)
  && /fetchMyActiveAlerts = async \(\) => \(await callRead/.test(apiSource) && /fetchAlertAccess = \(\) => callRead/.test(apiSource) && /regional_alert_list', \{ p_kind: kind, p_history: history, p_limit: limit \}/.test(apiSource) && /acknowledgeAlert = [^\n]*\n\s*call</.test(apiSource.replace(/\r\n/g, '\n')))
check('proveedor: que la base diga "el módulo no existe" no apaga la consulta para siempre (se vuelve a probar de a poco y al volver a la aplicación)', /UNAVAILABLE_POLL_MS/.test(providerSource) && /UNAVAILABLE_URGENT_GAP_MS/.test(providerSource) && !/if \(!profileId \|\| !availableRef\.current\) return/.test(providerSource) && /if \(!availableRef\.current\) setAvailable\(true\)/.test(providerSource))
const mainSource = readFileSync(new URL('../../../frontend/src/main.tsx', import.meta.url), 'utf8')
check('arranque: se revisa si hay versión nueva al volver a la aplicación y el registro del service worker se guarda para eso', /watchForSwUpdates\(\)/.test(mainSource) && /onRegisteredSW/.test(mainSource) && /setSwRegistration/.test(mainSource))
check('diagnóstico técnico: lo ven Informática y quien opera las alertas, no un receptor común, y no muestra secretos', /showTechnical = access\.is_informatica \|\| access\.can_control/.test(receptionSource) && !/endpoint|p256dh|auth_key|service_role|token/i.test(readFileSync(new URL('../../../frontend/src/components/regionalAlerts/AlertReceptionTechnical.tsx', import.meta.url), 'utf8')))

console.log(results.join('\n'))
const failed = results.filter((line) => line.startsWith('FAIL')).length
console.log(`\n${results.length - failed} PASS, ${failed} FAIL`)
process.exit(failed ? 1 : 0)
