// Pruebas de la lógica pura de Alertas Regionales en la aplicación (`npm run test:release`), sin navegador ni red:
//   1. enlace de ubicación (frontend/src/lib/locationLink.ts): qué enlaces acepta, cuáles rechaza y cuándo toma coordenadas;
//   2. simulacro rápido (frontend/src/lib/regionalAlertDrillTemplate.ts): los datos predefinidos, el aviso de lo que falta y lo que
//      se manda a la base;
//   3. apertura de un aviso del sistema (frontend/src/lib/pushOpen.ts): destino seguro y a qué ventana llevar a la persona;
//   4. cierre de avisos viejos de la barra del sistema (frontend/src/lib/alertNotifications.ts);
//   5. tocar un aviso (frontend/src/lib/pushOpen.ts, la misma función que usa el service worker): con la aplicación abierta, desactualizada
//      o cerrada, y con cada paso de la plataforma (focus, navigate, openWindow) forzado a fallar.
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

console.log(results.join('\n'))
const failed = results.filter((line) => line.startsWith('FAIL')).length
console.log(`\n${results.length - failed} PASS, ${failed} FAIL`)
process.exit(failed ? 1 : 0)
