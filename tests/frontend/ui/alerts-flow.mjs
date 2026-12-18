// Recorridos de Alertas Regionales (tests/frontend/ui): no miran solo que la pantalla abra, sino que cada paso del módulo haga lo que
// tiene que hacer contra el backend simulado (mock-supabase/mock80.mjs):
//   - aviso amarillo a pantalla completa: sin botón de "no puedo", con el aviso atrás bloqueado, "Recibir y preparar recursos",
//     ficha de recursos, envío y bloqueo;
//   - aviso rojo directo: no se puede postergar, la ficha rápida es obligatoria para marcar la salida, desplazándose y retorno;
//   - consola de Coordinación: cuartel sin respuesta con llamada, WhatsApp y registro de contacto;
//   - simulacro con su leyenda permanente;
//   - los mismos avisos en 320 px y 360 px, claro y oscuro, sin desborde horizontal.
// No toca ningún servidor real. Corre con: npm run test:alerts   (hace falta Google Chrome; ver README.md)
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installMock } from './mock-supabase/mock.mjs'
import { AUTH } from './mock-supabase/fixtures.mjs'
import { AL } from './mock-supabase/mock80.mjs'
import { PERSONAS } from './personas.mjs'

const require = createRequire(import.meta.url)
const PORT = 5199
const BASE = `http://localhost:${PORT}`
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; 23078PND5G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36'
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')

function sessionFor(who) {
  const sub = AUTH[who]
  const exp = Math.floor(Date.now() / 1000) + 86400
  return {
    access_token: `${b64({ alg: 'HS256' })}.${b64({ sub, exp, role: 'authenticated' })}.c2ln`,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: exp,
    refresh_token: 'r',
    user: { id: sub, aud: 'authenticated', role: 'authenticated', email: `${who}@example.org`, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
  }
}

async function isUp(url) {
  try {
    return (await fetch(url)).ok
  } catch {
    return false
  }
}

async function startApp() {
  if (await isUp(BASE)) throw new Error(`Ya hay algo escuchando en ${BASE}. Cerralo: nunca se reutiliza un servidor que pudiera estar conectado a la base real.`)
  const frontend = fileURLToPath(new URL('../../../frontend/', import.meta.url))
  const viteBin = join(dirname(createRequire(join(frontend, 'package.json')).resolve('vite/package.json')), 'bin', 'vite.js')
  const child = spawn(process.execPath, [viteBin, '--port', String(PORT), '--strictPort'], {
    cwd: frontend,
    env: { ...process.env, VITE_SUPABASE_URL: 'https://mock.supabase.local', VITE_SUPABASE_ANON_KEY: 'fake-anon-key', VITE_VAPID_PUBLIC_KEY: '' },
    stdio: 'ignore',
  })
  for (let i = 0; i < 120; i++) {
    if (await isUp(BASE)) return child
    await new Promise((r) => setTimeout(r, 500))
  }
  child.kill()
  throw new Error('La aplicación no arrancó en 60 s.')
}

const failures = []
let checks = 0
function check(ok, message) {
  checks++
  if (!ok) failures.push(message)
}

// Alto real de cada teléfono de prueba: 320×568, 360×800 y 390×844 (y 1366×860 de escritorio).
const heightFor = (width) => (width <= 320 ? 568 : width <= 360 ? 800 : width <= 390 ? 844 : width <= 768 ? 900 : 860)

async function open(browser, personaId, { width = 360, height = heightFor(width), theme = 'light' } = {}) {
  const persona = PERSONAS[personaId]
  const mobile = width <= 768
  const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, userAgent: mobile ? ANDROID : undefined, locale: 'es-AR' })
  context.setDefaultTimeout(8000)
  await installMock(context, { who: persona.who, mutate: persona.mutate, alerts: persona.alerts, v70: true, v71: true, v73: true, v80: true, mapRls: true })
  await context.addInitScript(({ s, t }) => {
    try {
      localStorage.setItem('sb-mock-auth-token', JSON.stringify(s))
      localStorage.setItem('siger4-theme', t)
    } catch {
      // sin almacenamiento: la prueba lo va a informar como pantalla en blanco
    }
  }, { s: sessionFor(persona.who), t: theme })
  const page = await context.newPage()
  page.on('dialog', (d) => d.dismiss().catch(() => undefined))
  return { context, page, calls: () => context.mock80.calls.map((c) => c.fn) }
}

// Con ALERTS_DEBUG=1 se agrega lo que la pantalla mostraba al fallar.
async function fail(page, tag, error) {
  // Con ALERTS_SHOTS=<carpeta> también se guarda una captura de lo que se veía.
  if (process.env.ALERTS_SHOTS) await page.screenshot({ path: join(process.env.ALERTS_SHOTS, `${tag.replace(/[^a-z0-9]+/gi, '_')}.png`) }).catch(() => undefined)
  let extra = ''
  if (process.env.ALERTS_DEBUG) extra = ' | ' + (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 700) + ' | ' + page.url()
  failures.push(`${tag}: ${String(error.message).split('\n')[0].slice(0, 160)}${extra}`)
}

const noHorizontalScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1)
const overlay = (page) => page.locator('[role=alertdialog]')

// ---- 1. Aviso amarillo: del aviso a la ficha enviada ----
async function yellowFlow(browser, { width, theme }) {
  const tag = `amarillo ${width}px ${theme}`
  const { context, page, calls } = await open(browser, 'receptor_alerta', { width, theme })
  try {
    await page.goto(`${BASE}/panel`, { timeout: 30000 })
    await overlay(page).waitFor({ timeout: 15000 })
    const text = (await overlay(page).innerText()).replace(/\s+/g, ' ')
    check(/ALERTA AMARILLA/.test(text), `${tag}: el aviso no dice ALERTA AMARILLA`)
    check(text.includes('Recibir y preparar recursos'), `${tag}: falta el botón "Recibir y preparar recursos"`)
    check(!/no puedo|no podemos|no puede responder|rechaz|declin/i.test(text), `${tag}: hay una opción para no responder (el cuartel está obligado a responder)`)
    check(await noHorizontalScroll(page), `${tag}: desborde horizontal con el aviso abierto`)
    check(await page.evaluate(() => document.getElementById('root')?.hasAttribute('inert') ?? false), `${tag}: la pantalla de atrás sigue accesible detrás del aviso`)
    check((await page.evaluate(() => document.activeElement?.closest('[role=alertdialog]') !== null)), `${tag}: el foco no está dentro del aviso`)

    // Recordármelo solo oculta el aviso en esta pantalla; no confirma nada.
    await page.getByRole('button', { name: /Recordármelo en 1 minuto/ }).click()
    await overlay(page).waitFor({ state: 'detached' })
    check(!calls().includes('regional_alert_acknowledge'), `${tag}: "Recordármelo" confirmó la recepción`)

    await page.reload()
    await overlay(page).waitFor({ timeout: 15000 })
    await page.getByRole('button', { name: 'Recibir y preparar recursos' }).first().click()
    await page.waitForURL(new RegExp(`/alertas-regionales/${AL.real}`), { timeout: 10000 })
    check(calls().includes('regional_alert_acknowledge'), `${tag}: no se llamó a la confirmación`)

    await page.getByRole('heading', { name: /Preparando respuesta: ficha de recursos/ }).waitFor({ timeout: 10000 })
    check((await overlay(page).count()) === 0, `${tag}: el aviso sigue arriba de la propia convocatoria`)
    await page.getByLabel('Agregar una unidad').selectOption({ index: 1 })
    await page.getByRole('button', { name: 'Agregar', exact: true }).click()
    // Sin efectivos ni responsable la ficha no se puede enviar.
    await page.getByRole('button', { name: 'Enviar ficha de recursos' }).click()
    await page.waitForTimeout(400)
    check(!calls().includes('regional_alert_submit_sheet'), `${tag}: se envió una ficha incompleta`)
    check((await page.locator('.field-error, [role=alert]').count()) > 0, `${tag}: no se explicó por qué falta la ficha`)

    await page.getByRole('spinbutton', { name: /Efectivos en la unidad/ }).fill('4')
    await page.getByLabel('Responsable de la unidad').fill('Jorge Pereyra')
    await page.getByLabel(/Equipamiento/).fill('Mangueras 45 mm')
    await page.getByRole('button', { name: 'Enviar ficha de recursos' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Enviar ficha', exact: true }).click()
    await page.getByRole('heading', { name: 'Ficha enviada' }).waitFor({ timeout: 10000 })
    check(calls().includes('regional_alert_save_sheet') && calls().includes('regional_alert_submit_sheet'), `${tag}: la ficha no se guardó y envió`)
    check(await noHorizontalScroll(page), `${tag}: desborde horizontal en la ficha`)
    const body = (await page.locator('main').innerText()).replace(/\s+/g, ' ')
    check(/bloqueada/i.test(body), `${tag}: no se avisa que la ficha quedó bloqueada`)
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// ---- 2. Aviso rojo directo: ficha rápida obligatoria, salida y retorno ----
async function redFlow(browser, { width, theme }) {
  const tag = `rojo ${width}px ${theme}`
  const { context, page, calls } = await open(browser, 'receptor_roja', { width, theme })
  try {
    await page.goto(`${BASE}/panel`, { timeout: 30000 })
    await overlay(page).waitFor({ timeout: 15000 })
    const text = (await overlay(page).innerText()).replace(/\s+/g, ' ')
    check(/ALERTA ROJA/.test(text), `${tag}: el aviso no dice ALERTA ROJA`)
    check(!/Recordármelo/.test(text), `${tag}: la alerta roja se puede postergar`)
    check(/Salida inmediata/.test(text), `${tag}: no muestra la instrucción extra de la alerta roja`)
    check(await noHorizontalScroll(page), `${tag}: desborde horizontal con el aviso rojo`)
    // Escape no puede cerrar un aviso rojo.
    await page.keyboard.press('Escape')
    check((await overlay(page).count()) === 1, `${tag}: Escape cerró el aviso rojo`)

    await page.getByRole('button', { name: 'Confirmar recepción de la alerta roja' }).first().click()
    await page.waitForURL(new RegExp(`/alertas-regionales/${AL.real}`), { timeout: 10000 })
    await page.getByRole('heading', { name: /Ficha rápida de recursos/ }).waitFor({ timeout: 10000 })
    // Sin ficha no hay salida.
    await page.getByRole('button', { name: 'Confirmar salida y marcar unidad desplazándose' }).click()
    await page.waitForTimeout(400)
    check(!calls().includes('regional_alert_mark_moving'), `${tag}: se marcó la salida sin ficha de recursos`)

    await page.getByLabel('Agregar una unidad').selectOption({ index: 1 })
    await page.getByRole('button', { name: 'Agregar', exact: true }).click()
    await page.getByRole('spinbutton', { name: /Efectivos en la unidad/ }).fill('3')
    await page.getByLabel('Responsable de la unidad').fill('Ana Ruiz')
    await page.getByRole('button', { name: 'Confirmar salida y marcar unidad desplazándose' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Confirmar salida', exact: true }).click()
    await page.getByRole('heading', { name: 'Unidad desplazándose' }).waitFor({ timeout: 10000 })
    check(calls().includes('regional_alert_save_sheet') && calls().includes('regional_alert_mark_moving'), `${tag}: no se guardó la ficha y marcó la salida`)

    await page.getByRole('button', { name: 'Retornó a su jurisdicción' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Confirmar retorno', exact: true }).click()
    await page.waitForTimeout(600)
    check(calls().includes('regional_alert_confirm_return'), `${tag}: no se confirmó el retorno`)
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// ---- 3. Consola de Coordinación: sin respuesta, llamada, WhatsApp y contacto ----
async function consoleFlow(browser, { width, theme }) {
  const tag = `consola ${width}px ${theme}`
  const { context, page, calls } = await open(browser, 'coordinador_regional', { width, theme })
  try {
    await page.goto(`${BASE}/alertas-regionales/${AL.real}`, { timeout: 30000 })
    await page.getByText(/Falta registrar el contacto con un cuartel/).first().waitFor({ timeout: 15000 })
    const tel = await page.locator('a[href^="tel:"]').count()
    const wa = await page.locator('a[href*="wa.me"]').count()
    check(tel > 0, `${tag}: no hay botón de llamada para el cuartel sin respuesta`)
    check(wa > 0, `${tag}: no hay botón de WhatsApp para el cuartel sin respuesta`)
    const waHref = (await page.locator('a[href*="wa.me"]').first().getAttribute('href')) ?? ''
    check(/text=/.test(waHref) && !/undefined|null/.test(waHref), `${tag}: el mensaje de WhatsApp está vacío o roto`)
    check(await noHorizontalScroll(page), `${tag}: desborde horizontal en la consola`)

    await page.getByRole('button', { name: 'Registrar contacto' }).first().click()
    await page.getByLabel('Medio').selectOption('llamada')
    await page.getByLabel('Resultado').selectOption('respondido')
    await page.getByRole('dialog').getByRole('button', { name: 'Registrar contacto' }).click()
    await page.waitForTimeout(600)
    check(calls().includes('regional_alert_register_contact'), `${tag}: no se registró el contacto`)
    await page.getByText(/Falta registrar el contacto con/).waitFor({ state: 'detached', timeout: 10000 }).catch(() => undefined)
    check((await page.getByText(/Falta registrar el contacto con un cuartel/).count()) === 0, `${tag}: el aviso de contacto pendiente sigue después de registrarlo`)

    // El simulacro lleva su leyenda permanente.
    await page.goto(`${BASE}/alertas-regionales/${AL.simulacro}`, { timeout: 30000 })
    await page.getByText('SIMULACRO — NO MOVILIZAR RECURSOS').first().waitFor({ timeout: 15000 })
    check(await noHorizontalScroll(page), `${tag}: desborde horizontal en el simulacro`)
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    check(await page.getByText('SIMULACRO — NO MOVILIZAR RECURSOS').first().isVisible(), `${tag}: la leyenda del simulacro no queda a la vista`)
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// ---- 4. Informe: PDF y CSV se generan de verdad en el navegador ----
async function reportFlow(browser, { width, theme }) {
  const tag = `informe ${width}px ${theme}`
  const { context, page, calls } = await open(browser, 'coordinador_regional', { width, theme })
  try {
    await page.goto(`${BASE}/alertas-regionales/${AL.cerrada}/informe`, { timeout: 30000 })
    await page.getByRole('button', { name: 'Descargar PDF' }).waitFor({ timeout: 15000 })
    check(await noHorizontalScroll(page), `${tag}: desborde horizontal en el informe`)

    const [pdf] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.getByRole('button', { name: 'Descargar PDF' }).click()])
    const pdfBytes = Buffer.from(await (await import('node:fs/promises')).readFile(await pdf.path()))
    check(/^alertas-regionales-convocatoria-AR-2026-0005\.pdf$/.test(pdf.suggestedFilename()), `${tag}: nombre raro del PDF (${pdf.suggestedFilename()})`)
    check(pdfBytes.subarray(0, 5).toString('latin1') === '%PDF-' && pdfBytes.length > 2000, `${tag}: el PDF no es un PDF válido o salió vacío (${pdfBytes.length} bytes)`)
    check(calls().includes('regional_alert_report_download'), `${tag}: la descarga del PDF no quedó registrada en la base`)

    const [csv] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.getByRole('button', { name: 'Descargar CSV' }).click()])
    const csvText = (await (await import('node:fs/promises')).readFile(await csv.path(), 'utf8'))
    check(csv.suggestedFilename().endsWith('.csv'), `${tag}: el CSV no termina en .csv`)
    check(csvText.includes('AR-2026-0005') && csvText.includes('Cuartel Norte'), `${tag}: el CSV no trae la convocatoria ni sus cuarteles`)
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// ---- 5. Quien no tiene el módulo no lo ve ni lo alcanza ----
async function noAccessFlow(browser) {
  const tag = 'sin acceso'
  const { context, page } = await open(browser, 'sec_regional', { width: 1366, height: 860 })
  try {
    await page.goto(`${BASE}/panel`, { timeout: 30000 })
    await page.waitForFunction(() => (document.querySelector('main')?.innerText ?? '').trim().length > 20, undefined, { timeout: 10000 })
    check((await page.getByRole('link', { name: 'Alertas Regionales' }).count()) === 0, `${tag}: el menú muestra Alertas Regionales a quien no tiene acceso`)
    check((await overlay(page).count()) === 0, `${tag}: aparece un aviso a quien no fue convocado`)
    await page.goto(`${BASE}/alertas-regionales`, { timeout: 30000 })
    await page.waitForTimeout(800)
    const text = (await page.locator('main').innerText()).replace(/\s+/g, ' ')
    check(/Esta sección es para la Coordinación Regional/i.test(text), `${tag}: la pantalla del módulo se abre sin permiso`)
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// Lo que se mandó a la base en la última llamada a ese RPC (el cuerpo tal cual).
const lastCall = (context, fn) => [...context.mock80.calls].reverse().find((c) => c.fn === fn)?.body

// ---- 6. Alta de convocatoria en pantalla completa: sin coordenadas, enlace + referencia, acciones siempre a mano ----
async function formFlow(browser, { width, theme }) {
  const tag = `formulario ${width}px ${theme}`
  const height = heightFor(width)
  const { context, page, calls } = await open(browser, 'informatica', { width, height, theme })
  try {
    await page.goto(`${BASE}/alertas-regionales/nueva`, { timeout: 30000 })
    const sheet = page.getByRole('dialog', { name: /Nueva convocatoria/ })
    await sheet.waitFor({ timeout: 15000 })
    const m = await page.evaluate(() => {
      const r = (el) => (el ? el.getBoundingClientRect() : null)
      const dlg = document.querySelector('.form-sheet')
      const head = r(document.querySelector('.form-sheet-head'))
      const body = r(document.querySelector('.form-sheet-body'))
      const foot = r(document.querySelector('.form-sheet-foot'))
      const close = r(document.querySelector('.form-sheet-close'))
      const submit = r(document.querySelector('.form-sheet-foot button[type=submit]'))
      return { vw: innerWidth, vh: innerHeight, dlg: r(dlg), head, body, foot, close, submit, titleCut: (() => { const t = document.querySelector('.form-sheet-title'); return t ? t.scrollWidth > t.clientWidth + 1 : false })() }
    })
    const mobile = width < 720
    if (mobile) check(m.dlg.width >= m.vw - 1 && m.dlg.height >= m.vh - 1, `${tag}: el formulario no ocupa toda la pantalla (${Math.round(m.dlg.width)}x${Math.round(m.dlg.height)} en ${m.vw}x${m.vh})`)
    check(m.close && m.close.top >= 0 && m.close.right <= m.vw && m.close.width >= 40 && m.close.height >= 40, `${tag}: el botón de cerrar no está a la vista o es chico`)
    check(m.submit && m.submit.bottom <= m.vh + 1 && m.submit.height >= 44, `${tag}: el botón principal no está a la vista abajo (${JSON.stringify(m.submit)})`)
    check(m.body.bottom <= m.foot.top + 1 && m.head.bottom <= m.body.top + 1, `${tag}: el contenido se superpone con el encabezado o con las acciones fijas`)
    check(!m.titleCut, `${tag}: el título está cortado`)
    check(await noHorizontalScroll(page), `${tag}: desborde horizontal`)
    check((await sheet.getByLabel(/latitud|longitud|coordenadas/i).count()) === 0, `${tag}: el formulario todavía pide coordenadas`)
    check((await sheet.getByLabel('Enlace de ubicación').count()) === 1 && (await sheet.getByLabel('Referencia o indicaciones').count()) === 1, `${tag}: faltan el enlace de ubicación o la referencia`)
    check(await page.evaluate(() => document.getElementById('root')?.hasAttribute('inert') ?? false), `${tag}: la pantalla de atrás sigue accesible detrás del formulario`)
    check(await page.evaluate(() => document.activeElement?.closest('.form-sheet') !== null), `${tag}: el foco no está dentro del formulario`)

    // Con el teclado abierto el área visible se achica (aquí, a poco más de la mitad): las acciones y el campo activo siguen a la vista.
    if (mobile) {
      await page.setViewportSize({ width, height: Math.round(height * 0.5) })
      await sheet.getByLabel('Enlace de ubicación').focus()
      await page.waitForTimeout(400)
      const k = await page.evaluate(() => {
        const foot = document.querySelector('.form-sheet-foot').getBoundingClientRect()
        const field = document.activeElement.getBoundingClientRect()
        const body = document.querySelector('.form-sheet-body').getBoundingClientRect()
        return { vh: innerHeight, footBottom: foot.bottom, fieldTop: field.top, fieldBottom: field.bottom, bodyTop: body.top, bodyBottom: body.bottom }
      })
      check(k.footBottom <= k.vh + 1, `${tag}: con el teclado abierto las acciones quedan fuera de la pantalla`)
      check(k.fieldTop >= k.bodyTop - 1 && k.fieldBottom <= k.bodyBottom + 1, `${tag}: con el teclado abierto el campo activo queda tapado`)
      await page.setViewportSize({ width, height })
    }

    // Carga solo con enlace (sin coordenadas ni referencia) y emite.
    await sheet.getByLabel('Cuartel que solicita la colaboración').selectOption({ index: 1 })
    await sheet.getByLabel('Qué ocurre').fill('Incendio de pastizal con viento fuerte')
    await sheet.getByLabel('Enlace de ubicación').fill('https://www.google.com/maps/@-31.62,-63.41,15z')
    check(/Enlace de Google Maps listo/.test(await sheet.innerText()), `${tag}: no se reconoce el enlace de Google Maps`)
    await sheet.getByLabel('Enlace de ubicación').fill('esto no es un enlace')
    check(/no puede tener espacios/.test(await sheet.innerText()), `${tag}: un texto con espacios no se explica`)
    await sheet.getByLabel('Enlace de ubicación').fill('esto-no-es-un-enlace')
    check(/No parece un enlace/.test(await sheet.innerText()), `${tag}: un enlace inválido no se explica`)
    await sheet.getByLabel('Enlace de ubicación').fill('https://www.google.com/maps/@-31.62,-63.41,15z')
    await sheet.getByRole('checkbox').first().check()
    await sheet.getByRole('button', { name: 'Emitir convocatoria' }).click()
    await page.locator('.modal').getByRole('button', { name: 'Emitir convocatoria' }).click()
    await page.waitForURL(new RegExp(`/alertas-regionales/${AL.real}`), { timeout: 10000 })
    const body = lastCall(context, 'regional_alert_create')
    const p = body?.p_payload
    check(calls().includes('regional_alert_create') && body?.p_issue === true, `${tag}: no se emitió la convocatoria`)
    check(p && p.kind === 'real' && p.location_url === 'https://www.google.com/maps/@-31.62,-63.41,15z' && p.latitude === -31.62 && p.longitude === -63.41 && !('reference_point' in p && p.reference_point), `${tag}: lo enviado no es el esperado (${JSON.stringify(p)})`)

    // Salir con datos sin guardar pide confirmación; con el formulario vacío, no.
    await page.goto(`${BASE}/alertas-regionales/nueva`, { timeout: 30000 })
    await sheet.waitFor({ timeout: 15000 })
    await sheet.getByRole('button', { name: 'Cerrar' }).click()
    await page.waitForURL(/\/alertas-regionales$/, { timeout: 10000 })
    check(!(await page.locator('.modal').count()), `${tag}: cerrar un formulario vacío pidió confirmación`)
    await page.goto(`${BASE}/alertas-regionales/nueva`, { timeout: 30000 })
    await sheet.waitFor({ timeout: 15000 })
    await sheet.getByLabel('Qué ocurre').fill('Algo sin guardar')
    await sheet.getByRole('button', { name: 'Cerrar' }).click()
    await page.locator('.modal').getByText('¿Salir sin guardar?').waitFor({ timeout: 5000 })
    await page.keyboard.press('Escape')
    check((await sheet.count()) === 1 && (await sheet.getByLabel('Qué ocurre').inputValue()) === 'Algo sin guardar', `${tag}: al no confirmar la salida se perdió lo escrito`)
    await sheet.getByRole('button', { name: 'Cerrar' }).click()
    await page.locator('.modal').getByRole('button', { name: 'Salir' }).click()
    await page.waitForURL(/\/alertas-regionales$/, { timeout: 10000 })
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// ---- 7. Simulacro rápido: solo a quién y con qué nivel; el resto es el escenario predefinido ----
async function quickDrillFlow(browser, { width, theme }) {
  const tag = `simulacro rápido ${width}px ${theme}`
  const { context, page, calls } = await open(browser, 'informatica', { width, theme })
  try {
    await page.goto(`${BASE}/alertas-regionales/simulacro-rapido`, { timeout: 30000 })
    const sheet = page.getByRole('dialog', { name: /Simulacro rápido/ })
    await sheet.waitFor({ timeout: 15000 })
    check((await sheet.getByText('SIMULACRO — NO MOVILIZAR RECURSOS').first().isVisible()), `${tag}: la leyenda del simulacro no está a la vista`)
    check(await noHorizontalScroll(page), `${tag}: desborde horizontal`)
    const start = sheet.getByRole('button', { name: /^Iniciar simulacro/ })
    check(await start.isDisabled(), `${tag}: se puede iniciar sin haber elegido ningún cuartel`)
    check(await sheet.getByRole('radio', { name: /Amarilla/ }).isChecked(), `${tag}: no arranca en amarilla`)
    check(/Simulacro de convocatoria regional — IIFF en Villa del Rosario/.test(await sheet.innerText()), `${tag}: no muestra el escenario predefinido`)
    check((await sheet.getByLabel('Título').count()) === 0 || !(await sheet.getByLabel('Título').isVisible()), `${tag}: los datos del escenario están a la vista en vez de plegados`)

    // Modificar datos: está plegado y trae los valores predefinidos.
    await sheet.getByText('Modificar datos del simulacro').click()
    check((await sheet.getByLabel('Tipo de emergencia').inputValue()) === 'IIFF' && (await sheet.getByLabel('Localidad').inputValue()) === 'Villa del Rosario', `${tag}: los datos modificables no traen los valores predefinidos`)
    await sheet.getByLabel('Localidad').fill('Las Varillas')
    check(/IIFF en Las Varillas/.test(await sheet.innerText()), `${tag}: cambiar la localidad no actualiza el título`)
    await sheet.getByRole('button', { name: 'Volver a los datos predefinidos' }).click()
    check((await sheet.getByLabel('Localidad').inputValue()) === 'Villa del Rosario', `${tag}: no se restauraron los datos predefinidos`)

    // Roja directa a todos los cuarteles.
    await sheet.getByRole('radio', { name: /Roja directa/ }).check()
    await sheet.getByRole('button', { name: 'Todos los cuarteles' }).click()
    check(/Iniciar simulacro en roja/.test(await sheet.innerText()), `${tag}: el botón no indica que arranca en roja`)
    await sheet.getByRole('button', { name: /^Iniciar simulacro/ }).click()
    await page.locator('.modal').getByRole('button', { name: 'Iniciar simulacro' }).click()
    await page.waitForURL(new RegExp(`/alertas-regionales/${AL.simulacro}`), { timeout: 10000 })
    const p = lastCall(context, 'regional_alert_create')?.p_payload
    check(calls().includes('regional_alert_create'), `${tag}: no se inició el simulacro`)
    check(p && p.kind === 'simulacro' && p.requesting_station_name === 'Coordinación Regional' && /IIFF en Villa del Rosario/.test(p.description) && p.reference_point === 'Villa del Rosario' && p.latitude === null && p.longitude === null, `${tag}: lo enviado no es el escenario esperado (${JSON.stringify(p)})`)
    check(Array.isArray(p?.stations) && p.stations.length >= 2 && p.stations.every((x) => x.level === 'roja'), `${tag}: no se convocó a todos en roja`)
    check(lastCall(context, 'regional_alert_create')?.p_issue === true, `${tag}: el simulacro quedó en borrador`)
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// Quien no opera convocatorias no puede iniciar simulacros.
async function quickDrillDeniedFlow(browser) {
  const tag = 'simulacro rápido sin permiso'
  const { context, page } = await open(browser, 'receptor_alerta', { width: 360 })
  try {
    await page.goto(`${BASE}/alertas-regionales/simulacro-rapido`, { timeout: 30000 })
    await page.getByText(/Solo la Coordinación Regional e Informática y Estadística pueden iniciar simulacros/).first().waitFor({ timeout: 15000 })
    check((await page.getByRole('dialog', { name: /Simulacro rápido/ }).count()) === 0, `${tag}: se abrió el formulario sin permiso`)
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// ---- 8. Inicio de Coordinación: la tarjeta de Alertas Regionales va primero y muestra números reales ----
async function homeFlow(browser, { width, theme }) {
  const tag = `inicio ${width}px ${theme}`
  for (const persona of ['coordinador_regional', 'informatica']) {
    const { context, page } = await open(browser, persona, { width, theme })
    try {
      await page.goto(`${BASE}/panel`, { timeout: 30000 })
      const home = page.locator('section.ra-home')
      await home.waitFor({ timeout: 15000 })
      const first = await page.evaluate(() => document.querySelector('.app-content')?.firstElementChild?.classList.contains('ra-home') ?? false)
      check(first, `${tag} (${persona}): la tarjeta de Alertas Regionales no es lo primero del Inicio`)
      const red = home.locator('.ra-alert-card.is-red:not(.is-drill)')
      await red.first().waitFor({ timeout: 10000 })
      const text = (await red.first().innerText()).replace(/\s+/g, ' ')
      check(/ALERTA ROJA/.test(text) && /Convocados 5/.test(text) && /Confirmaron 4/.test(text) && /Sin confirmar 1/.test(text) && /Desplazándose 1/.test(text), `${tag} (${persona}): los números de la tarjeta roja no son los de la base (${text.slice(0, 200)})`)
      check((await red.first().getByRole('link', { name: 'Abrir convocatoria' }).getAttribute('href'))?.endsWith(`/alertas-regionales/${AL.real}`) ?? false, `${tag} (${persona}): "Abrir convocatoria" no lleva a la convocatoria`)
      const drill = home.locator('.ra-alert-card.is-drill')
      check((await drill.count()) >= 1 && /SIMULACRO — NO MOVILIZAR RECURSOS/.test(await drill.first().innerText()) && /SIMULACRO · ALERTA/.test(await drill.first().innerText()), `${tag} (${persona}): el simulacro no lleva su leyenda en la tarjeta`)
      check(await home.getByRole('link', { name: 'Iniciar convocatoria' }).count() === 1 && await home.getByRole('link', { name: 'Iniciar simulacro rápido' }).count() === 1, `${tag} (${persona}): faltan los accesos para iniciar convocatoria o simulacro rápido`)
      // El halo se anima con transform/opacity y se apaga con "reducir movimiento".
      const anim = await page.evaluate(() => { const el = document.querySelector('.ra-alert-card.is-red'); return el ? getComputedStyle(el, '::before').animationName : null })
      check(anim === 'ra-halo', `${tag} (${persona}): la alerta roja no tiene su halo (${anim})`)
      check(await noHorizontalScroll(page), `${tag} (${persona}): desborde horizontal`)

      // Sin convocatorias abiertas: tarjeta tranquila (no roja) con los accesos y el historial.
      await page.route('**/rest/v1/rpc/regional_alert_list', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
      await page.reload()
      await page.getByText('No hay convocatorias activas.').waitFor({ timeout: 15000 })
      check((await home.locator('.ra-alert-card').count()) === 0, `${tag} (${persona}): con todo en calma sigue una tarjeta de alerta`)
      for (const name of ['Iniciar convocatoria', 'Iniciar simulacro rápido', 'Convocatorias activas', 'Historial']) {
        check((await home.getByRole('link', { name }).count()) === 1, `${tag} (${persona}): falta "${name}" en la tarjeta sin convocatorias`)
      }
      check(await noHorizontalScroll(page), `${tag} (${persona}): desborde horizontal sin convocatorias`)
    } catch (error) {
      await fail(page, `${tag} (${persona})`, error)
    } finally {
      await context.close()
    }
  }
}

// Reducir movimiento: sin halos ni entradas animadas, y la interfaz sigue completa.
async function reducedMotionFlow(browser) {
  const tag = 'reducir movimiento'
  const { context, page } = await open(browser, 'coordinador_regional', { width: 360, theme: 'light' })
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(`${BASE}/panel`, { timeout: 30000 })
    await page.locator('.ra-alert-card.is-red').first().waitFor({ timeout: 15000 })
    const m = await page.evaluate(() => {
      const el = document.querySelector('.ra-alert-card.is-red')
      const before = getComputedStyle(el, '::before')
      const main = document.querySelector('.app-content > *')
      return { halo: before.display, enter: parseFloat(getComputedStyle(main).animationDuration) * 1000, fast: getComputedStyle(document.documentElement).getPropertyValue('--motion-normal').trim() }
    })
    check(m.halo === 'none', `${tag}: el halo sigue animándose`)
    check(m.enter <= 1 && /^0\.01ms$/.test(m.fast), `${tag}: las entradas de pantalla siguen animadas (${m.enter} ms, token ${m.fast})`)
    check(await page.getByRole('link', { name: 'Abrir convocatoria' }).first().isVisible(), `${tag}: la interfaz no funciona sin animaciones`)
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// ---- 9. Aviso a pantalla completa: acción a mano, sonido y vibración que nunca bloquean, varias alertas, levantamiento ----
async function overlayFlow(browser, { width, theme }) {
  const tag = `aviso completo ${width}px ${theme}`
  const { context, page, calls } = await open(browser, 'receptor_roja', { width, theme })
  try {
    // El sonido y la vibración fallan de todas las formas posibles: el aviso y la confirmación tienen que funcionar igual.
    await context.addInitScript(() => {
      window.__vibrate = []
      Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (p) => { window.__vibrate.push(p); throw new Error('vibración negada') } })
      window.AudioContext = class { constructor() { throw new Error('sin audio') } }
      window.webkitAudioContext = undefined
    })
    await page.goto(`${BASE}/panel`, { timeout: 30000 })
    await overlay(page).waitFor({ timeout: 15000 })
    check(await noHorizontalScroll(page), `${tag}: desborde horizontal con el aviso`)
    const m = await page.evaluate(() => {
      const r = (el) => (el ? el.getBoundingClientRect() : null)
      const primary = r(document.querySelector('.ra-ov-primary'))
      const frame = r(document.querySelector('.ra-ov-frame'))
      return { vh: innerHeight, vw: innerWidth, primary, frame, theme: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'), rest: getComputedStyle(document.documentElement).getPropertyValue('--color-header-bg').trim() }
    })
    check(m.primary && m.primary.bottom <= m.vh + 1 && m.primary.top >= 0 && m.primary.height >= 48, `${tag}: el botón de confirmar no está a la vista sin desplazarse (${JSON.stringify(m.primary)}, alto ${m.vh})`)
    check(m.frame.width >= Math.min(m.vw, 720) - 1 && m.frame.height >= m.vh - 1, `${tag}: el aviso no ocupa toda la pantalla`)
    check(/^#[0-9a-f]{6}$/i.test(m.theme ?? '') && m.theme !== m.rest, `${tag}: la barra de estado no toma el color de la alerta (${m.theme}, reposo ${m.rest})`)
    const text = (await overlay(page).innerText()).replace(/\s+/g, ' ')
    check(/ALERTA ROJA/.test(text) && /Receptor:/.test(text) && /Cuartel/.test(text) && /desde las \d{2}:\d{2}/.test(text), `${tag}: el aviso no muestra nivel, cuartel, receptor y hora (${text.slice(0, 160)})`)
    check(!/Latitud|Longitud|\(-?\d+\.\d{4,}/.test(text), `${tag}: el aviso muestra coordenadas`)
    check((await overlay(page).getByRole('link', { name: /Abrir ubicación en/ }).count()) >= 1, `${tag}: no hay botón para abrir la ubicación`)

    await page.getByRole('button', { name: /Confirmar recepción de la alerta roja/ }).click()
    await page.waitForURL(new RegExp(`/alertas-regionales/${AL.real}`), { timeout: 10000 })
    check(calls().includes('regional_alert_acknowledge'), `${tag}: el sonido o la vibración con falla impidieron confirmar`)
    check((await overlay(page).count()) === 0, `${tag}: el aviso sigue después de confirmar`)
    const v = await page.evaluate(() => window.__vibrate)
    check(v.length === 0 || v.at(-1) === 0, `${tag}: la vibración no se detuvo al confirmar (${JSON.stringify(v)})`)
    const themeAfter = await page.evaluate(() => document.querySelector('meta[name="theme-color"]')?.getAttribute('content'))
    check(themeAfter === m.rest, `${tag}: la barra de estado no volvió al color del tema (${themeAfter}, esperado ${m.rest})`)
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// Dos convocatorias a la vez (una real y un simulacro): se muestra la más urgente, la otra queda a mano; al levantarse, el aviso se va.
async function severalAlertsFlow(browser, { width, theme }) {
  const tag = `dos alertas a la vez ${width}px ${theme}`
  const { context, page, calls } = await open(browser, 'receptor_roja', { width, theme })
  try {
    context.mock80.state.withDrill = true
    await page.goto(`${BASE}/panel`, { timeout: 30000 })
    await overlay(page).waitFor({ timeout: 15000 })
    const text = (await overlay(page).innerText()).replace(/\s+/g, ' ')
    check(/ALERTA ROJA/.test(text) && /1\/2/.test(text), `${tag}: no se ve que hay dos alertas y que la más urgente (la roja real) va primero (${text.slice(0, 200)})`)
    check(!/SIMULACRO — NO MOVILIZAR RECURSOS/.test(text.split('Otras alertas pendientes')[0]), `${tag}: la alerta real muestra la leyenda de simulacro`)
    check(/Otras alertas pendientes \(1\)/.test(text) && /SIMULACRO · ALERTA/.test(text.split('Otras alertas pendientes')[1] ?? ''), `${tag}: el simulacro no queda a mano en "Otras alertas"`)
    check(await noHorizontalScroll(page), `${tag}: desborde horizontal`)
    // Se puede mirar la otra sin confirmar la primera: lleva su leyenda y nada se confirma por mirarla.
    await overlay(page).locator('.ra-ov-other').first().click()
    await overlay(page).getByText('SIMULACRO — NO MOVILIZAR RECURSOS').first().waitFor({ timeout: 5000 })
    check(/2\/2/.test(await overlay(page).innerText()) && !calls().includes('regional_alert_acknowledge'), `${tag}: cambiar de alerta confirmó algo o no cambió el contador`)
    check(await noHorizontalScroll(page), `${tag}: desborde horizontal con el simulacro a la vista`)
    // Se levanta la convocatoria: el aviso se va solo, sin tocar nada, en la próxima consulta.
    context.mock80.state.lifted = true
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')) })
    await overlay(page).waitFor({ state: 'detached', timeout: 20000 })
    check(!calls().includes('regional_alert_acknowledge'), `${tag}: se confirmó sin que nadie tocara nada`)
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// El ingreso conserva a dónde iba la persona (el aviso que tocó) y no la deja en el Inicio.
async function returnAfterLoginFlow(browser) {
  const tag = 'ingreso desde un aviso'
  const persona = PERSONAS.receptor_alerta
  const context = await browser.newContext({ viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true, userAgent: ANDROID, locale: 'es-AR' })
  context.setDefaultTimeout(8000)
  await installMock(context, { who: persona.who, mutate: persona.mutate, alerts: persona.alerts, v70: true, v71: true, v73: true, v80: true, mapRls: true })
  const page = await context.newPage()
  try {
    // Sin sesión guardada: la aplicación pide ingresar y, al ingresar, vuelve a la convocatoria que la persona iba a abrir.
    await page.route('**/auth/v1/token*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sessionFor(persona.who)) }))
    await page.goto(`${BASE}/alertas-regionales/${AL.real}?cuartel=${AL.sPend}`, { timeout: 30000 })
    await page.waitForURL(/\/login/, { timeout: 15000 })
    await page.locator('#email').fill('receptor@example.org')
    await page.locator('#password').fill('una-clave-de-prueba')
    await page.getByRole('button', { name: 'Ingresar', exact: true }).click()
    await page.waitForURL(new RegExp(`/alertas-regionales/${AL.real}`), { timeout: 15000 })
    check(page.url().includes(`cuartel=${AL.sPend}`), `${tag}: al volver se perdió el cuartel indicado en el enlace del aviso (${page.url()})`)
    check(!/\/panel$/.test(new URL(page.url()).pathname), `${tag}: la persona quedó en el Inicio en vez de en la convocatoria`)
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// ---- Puerta global: la alerta aparece sola, sin pasar por la campanita ----
// Lo que se simula es lo que pasa en un teléfono: la aplicación está abierta en una pantalla cualquiera, la alerta se crea después y
// llega el aviso del sistema (el service worker le avisa a la ventana). Nadie toca la campanita ni el indicador del encabezado.
const pushMessage = (page, alertId = null) =>
  page.evaluate((id) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'regional-alert-push', alert_id: id } })), alertId)
const insideViewport = (box, vp) => box && box.x >= -0.5 && box.y >= -0.5 && box.x + box.width <= vp.width + 0.5 && box.y + box.height <= vp.height + 0.5

async function gateFlow(browser, { width, theme }) {
  const tag = 'puerta global ' + width + 'px ' + theme
  const { context, page, calls } = await open(browser, 'receptor_roja', { width, theme })
  try {
    const S = context.mock80.state
    S.lifted = true // todavía no hay alerta
    await page.goto(BASE + '/calendario', { timeout: 30000 })
    await page.waitForTimeout(1200)
    check((await overlay(page).count()) === 0, tag + ': hay pantalla de alerta sin que haya alerta')
    // La campanita del encabezado (desde la 1.24.0 el menú lateral también tiene un enlace «Notificaciones» con nombre accesible).
    const bellBefore = await page.locator('.app-header [aria-label^="Notificaciones"]').count()
    S.lifted = false
    await pushMessage(page)
    await overlay(page).waitFor({ timeout: 6000 })
    check(bellBefore === 1, tag + ': no hay campanita en el encabezado para comparar')
    const text = (await overlay(page).innerText()).replace(/\s+/g, ' ')
    check(/ALERTA ROJA/.test(text) && /Convocatoria real/.test(text), tag + ': la pantalla no dice alerta roja real (' + text.slice(0, 160) + ')')
    check(/Conectado|Actualizando/.test(text), tag + ': la pantalla no muestra el estado de la conexión (' + text.slice(0, 220) + ')')
    check(await page.evaluate(() => document.getElementById('root')?.hasAttribute('inert') === true), tag + ': el fondo no quedó bloqueado mientras la alerta está a la vista')
    check(await noHorizontalScroll(page), tag + ': desborde horizontal')
    const vp = page.viewportSize()
    const primary = overlay(page).locator('.ra-ov-primary')
    const box = await primary.boundingBox()
    check(insideViewport(box, vp), tag + ': el botón principal no está completo dentro de la pantalla (' + JSON.stringify(box) + ')')
    // Tocar algo que no es un botón habilita el sonido y quita el cartel: el botón principal no se corre ni un píxel.
    await overlay(page).locator('.ra-overlay-sub').click()
    const box2 = await primary.boundingBox()
    check(box && box2 && Math.abs(box.y - box2.y) < 0.5 && Math.abs(box.height - box2.height) < 0.5, tag + ': el botón principal se movió al habilitarse el sonido (' + JSON.stringify([box, box2]) + ')')
    await primary.click()
    await overlay(page).waitFor({ state: 'detached', timeout: 8000 })
    check(calls().filter((c) => c === 'regional_alert_acknowledge').length === 1, tag + ': la confirmación no se registró una sola vez')
    check(await page.evaluate(() => document.getElementById('root')?.hasAttribute('inert') !== true), tag + ': el fondo siguió bloqueado después de confirmar')
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// El primer toque de la persona sobre el botón principal confirma: nada que aparezca o cambie en la pantalla se lo come.
async function gateFirstTapFlow(browser, { width, theme }) {
  const tag = 'primer toque ' + width + 'px ' + theme
  const { context, page, calls } = await open(browser, 'receptor_alerta', { width, theme })
  try {
    await page.goto(BASE + '/panel', { timeout: 30000 })
    await overlay(page).waitFor({ timeout: 15000 })
    // Primer y único toque de la sesión, directo al botón (el cartel del sonido todavía está a la vista).
    await overlay(page).locator('.ra-ov-primary').click()
    await overlay(page).waitFor({ state: 'detached', timeout: 8000 })
    check(calls().filter((c) => c === 'regional_alert_acknowledge').length === 1, tag + ': el primer toque no confirmó la recepción')
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// Volver de segundo plano con la alerta ya creada: aparece sola.
async function returnFromBackgroundFlow(browser) {
  const tag = 'volver de segundo plano'
  const { context, page } = await open(browser, 'receptor_alerta', { width: 360 })
  try {
    const S = context.mock80.state
    S.lifted = true
    await page.goto(BASE + '/mapa', { timeout: 30000 })
    await page.waitForTimeout(1200)
    S.lifted = false
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')) })
    await overlay(page).waitFor({ timeout: 6000 })
    check(/ALERTA AMARILLA/.test(await overlay(page).innerText()), tag + ': no apareció la alerta amarilla al volver')
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// Tocar el aviso del sistema abre la convocatoria: la pantalla operativa aparece igual (confirmar de un toque); si la persona abre la
// convocatoria desde ahí, dentro de ella no se superpone nada, y al salir sin confirmar la pantalla vuelve.
async function openedFromPushFlow(browser) {
  const tag = 'abierta desde el aviso del sistema'
  const { context, page, calls } = await open(browser, 'receptor_alerta', { width: 360 })
  try {
    await page.goto(BASE + '/alertas-regionales/' + AL.real + '?cuartel=' + AL.sPend, { timeout: 30000 })
    await overlay(page).waitFor({ timeout: 15000 })
    check(new URL(page.url()).pathname === '/alertas-regionales/' + AL.real, tag + ': la persona no quedó en la convocatoria (' + page.url() + ')')
    await overlay(page).getByRole('button', { name: 'Abrir la convocatoria' }).click()
    await overlay(page).waitFor({ state: 'detached', timeout: 6000 })
    check(new URL(page.url()).pathname === '/alertas-regionales/' + AL.real, tag + ': abrir la convocatoria cambió de pantalla')
    await page.waitForTimeout(1500)
    check((await overlay(page).count()) === 0, tag + ': la pantalla de alerta se superpuso dentro de la convocatoria que la persona abrió')
    // Sale sin confirmar: vuelve la pantalla.
    await page.locator('a.app-header-home').click()
    await overlay(page).waitFor({ timeout: 8000 })
    check(!calls().includes('regional_alert_acknowledge'), tag + ': se confirmó sin que nadie lo pidiera')
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// Una consulta colgada (la conexión murió mientras la aplicación estaba en segundo plano) no demora a la alerta que llega después.
async function hungRequestFlow(browser) {
  const tag = 'consulta colgada'
  const { context, page } = await open(browser, 'receptor_roja', { width: 360 })
  try {
    const S = context.mock80.state
    S.lifted = true
    let held = 0
    await context.route('**/rpc/regional_alert_my_active*', async (route) => {
      if (S.holdNext && held === 0) {
        held += 1
        await new Promise((resolve) => setTimeout(resolve, 20000))
      }
      await route.fallback().catch(() => undefined)
    })
    await page.goto(BASE + '/calendario', { timeout: 30000 })
    await page.waitForTimeout(1500)
    S.holdNext = true
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))) // esta consulta se cuelga
    await page.waitForTimeout(400)
    S.lifted = false
    const t0 = Date.now()
    await pushMessage(page)
    await overlay(page).waitFor({ timeout: 12000 })
    check(Date.now() - t0 < 9000, tag + ': la alerta esperó a la consulta colgada (' + (Date.now() - t0) + ' ms)')
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// Sin red: la alerta sigue a la vista, lo dice, y el botón no sale de la pantalla; al volver la red, lo dice también.
async function offlineFlow(browser) {
  const tag = 'sin conexión'
  const { context, page } = await open(browser, 'receptor_alerta', { width: 360 })
  try {
    await page.goto(BASE + '/panel', { timeout: 30000 })
    await overlay(page).waitFor({ timeout: 15000 })
    await context.setOffline(true)
    await page.locator('.ra-ov-offline').waitFor({ timeout: 6000 })
    check(/Sin conexión/.test(await overlay(page).locator('.ra-ov-status').innerText()), tag + ': la línea de estado no dice que no hay conexión')
    check(insideViewport(await overlay(page).locator('.ra-ov-primary').boundingBox(), page.viewportSize()), tag + ': el botón principal salió de la pantalla con el aviso de conexión')
    await context.setOffline(false)
    await page.locator('.ra-ov-offline').waitFor({ state: 'detached', timeout: 8000 })
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// Teléfono de lado: las acciones quedan a la vista (a la derecha) y nada se corta, en dos tamaños de teléfono horizontal.
async function landscapeFlow(browser) {
  for (const [width, height] of [[740, 360], [568, 320]]) {
    const tag = 'teléfono de lado ' + width + 'x' + height
    const { context, page } = await open(browser, 'receptor_roja', { width, height })
    try {
      await page.goto(BASE + '/panel', { timeout: 30000 })
      await overlay(page).waitFor({ timeout: 15000 })
      const vp = page.viewportSize()
      const primary = await overlay(page).locator('.ra-ov-primary').boundingBox()
      check(insideViewport(primary, vp), tag + ': el botón principal no entra en la pantalla (' + JSON.stringify(primary) + ')')
      check(primary && primary.x > vp.width * 0.5, tag + ': las acciones no quedaron en la columna de la derecha (' + JSON.stringify(primary) + ')')
      const head = await overlay(page).locator('.ra-ov-head').boundingBox()
      check(insideViewport(head, vp) && head.y <= 1, tag + ': la cabecera no está a la vista')
      check(await noHorizontalScroll(page), tag + ': desborde horizontal')
    } catch (error) {
      await fail(page, tag, error)
    } finally {
      await context.close()
    }
  }
}

// La opción propia de sonido: apagada, la pantalla lo dice y la alerta sigue funcionando.
async function soundOptionFlow(browser) {
  const tag = 'sonido apagado en la aplicación'
  const { context, page } = await open(browser, 'receptor_roja', { width: 360 })
  try {
    await context.addInitScript(() => localStorage.setItem('siger4-alert-sound', 'off'))
    await page.goto(BASE + '/panel', { timeout: 30000 })
    await overlay(page).waitFor({ timeout: 15000 })
    check(/sonido de las alertas está apagado/.test(await overlay(page).innerText()), tag + ': la pantalla no avisa que el sonido está apagado')
    await overlay(page).locator('.ra-ov-primary').click()
    await overlay(page).waitFor({ state: 'detached', timeout: 8000 })
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// Diagnóstico de recepción en Mi perfil y ajustes: lo ve quien participa de las alertas, dice cada estado y el sonido se apaga y se
// enciende. Quien no participa no lo ve.
async function receptionCardFlow(browser) {
  for (const [width, theme] of [[320, 'light'], [1366, 'dark']]) {
    const tag = 'diagnóstico de recepción ' + width + 'px ' + theme
    const { context, page } = await open(browser, 'informatica', { width, theme })
    try {
      await page.goto(BASE + '/ajustes', { timeout: 30000 })
      const card = page.locator('.ra-reception')
      await card.waitFor({ timeout: 10000 })
      check((await card.locator('.ra-reception-row').count()) === 5, tag + ': el diagnóstico no muestra las cinco comprobaciones')
      const text = (await card.innerText()).replace(/\s+/g, ' ')
      check(/Permiso de notificaciones/.test(text) && /Avisos con la aplicación cerrada/.test(text) && /Última notificación recibida/.test(text) && /Sonido dentro de la aplicación/.test(text), tag + ': faltan comprobaciones (' + text.slice(0, 200) + ')')
      await card.locator('.ra-reception-help:not(.ra-reception-tech) summary').click()
      check(/SIGER4 no puede/.test(await card.innerText()) && /No molestar/.test(await card.innerText()), tag + ': no explica lo que depende del teléfono')
      await card.getByRole('checkbox').uncheck()
      check((await page.evaluate(() => localStorage.getItem('siger4-alert-sound'))) === 'off', tag + ': apagar el sonido no se guardó')
      check(/Apagado/.test(await card.innerText()), tag + ': el diagnóstico no refleja el sonido apagado')
      check(await noHorizontalScroll(page), tag + ': desborde horizontal')
    } catch (error) {
      await fail(page, tag, error)
    } finally {
      await context.close()
    }
  }
  const tag = 'diagnóstico de recepción sin acceso'
  const { context, page } = await open(browser, 'integrante', { width: 360 })
  try {
    await page.goto(BASE + '/ajustes', { timeout: 30000 })
    await page.getByRole('heading', { name: 'Notificaciones push' }).waitFor({ timeout: 10000 })
    check((await page.locator('.ra-reception').count()) === 0, tag + ': una persona sin acceso a las alertas ve el diagnóstico')
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// El servidor responde "ese módulo no existe" un instante (recarga de su esquema, migraciones en curso): la pantalla de alerta no se
// apaga hasta cerrar y abrir SIGER4. Antes, un solo aviso así dejaba al proveedor sin consultar nunca más.
async function moduleUnavailableFlow(browser) {
  const tag = 'módulo no disponible un instante'
  const { context, page, calls } = await open(browser, 'receptor_roja', { width: 360 })
  try {
    const S = context.mock80.state
    S.lifted = true
    let broken = true
    let unavailableAnswers = 0
    await context.route('**/rpc/regional_alert_my_active*', async (route) => {
      if (broken) {
        unavailableAnswers += 1
        await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST202', message: 'Could not find the function public.regional_alert_my_active', details: null, hint: null }) })
        return
      }
      await route.fallback().catch(() => undefined)
    })
    await page.goto(BASE + '/calendario', { timeout: 30000 })
    await page.waitForTimeout(1500)
    check(unavailableAnswers >= 1, tag + ': la prueba no llegó a simular el error')
    // El servidor se recupera y hay una alerta roja esperando. La persona vuelve a la aplicación.
    broken = false
    S.lifted = false
    await page.waitForTimeout(5200)
    const t0 = Date.now()
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')) })
    await overlay(page).waitFor({ timeout: 9000 })
    check(Date.now() - t0 < 6000, tag + ': la alerta tardó ' + (Date.now() - t0) + ' ms en aparecer tras recuperarse el servidor')
    check(calls().filter((fn) => fn === 'regional_alert_my_active').length >= 1, tag + ': no volvió a consultar')
  } catch (error) {
    await fail(page, tag, error)
  } finally {
    await context.close()
  }
}

// Detalle técnico de la recepción: lo ven Informática y quien opera las alertas; un receptor común no. Compara la versión del aparato
// con la publicada y no muestra nada secreto.
async function technicalDiagnosticFlow(browser) {
  for (const [personaId, expected] of [['informatica', true], ['receptor_alerta', false]]) {
    const tag = 'diagnóstico técnico (' + personaId + ')'
    const { context, page } = await open(browser, personaId, { width: 360 })
    try {
      await context.route('**/version.json*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: '9.9.9', commit: 'abcdef0' }) }))
      await page.goto(BASE + '/ajustes', { timeout: 30000 })
      await page.locator('.ra-reception').waitFor({ timeout: 10000 })
      const tech = page.locator('.ra-reception-tech')
      if (!expected) {
        check((await tech.count()) === 0, tag + ': un receptor común ve el detalle técnico')
        continue
      }
      await tech.locator('summary').click()
      await page.waitForTimeout(600)
      const text = (await tech.innerText()).replace(/\s+/g, ' ')
      for (const label of ['Versión de SIGER4 en este aparato', 'Service worker', 'Permiso de notificaciones', 'Suscripción para avisos', 'Perfil y alcance', 'Última consulta de alertas', 'Alertas pendientes de acción', 'Último mensaje del service worker', 'Cambios en vivo', 'Último error', 'Motivo de presentación o descarte']) {
        check(text.includes(label), tag + ': falta «' + label + '»')
      }
      check(/publicada: 9\.9\.9/.test(text) && /actualizalo/.test(text), tag + ': no avisa que el aparato tiene una versión distinta de la publicada (' + text.slice(0, 160) + ')')
      check(!/eyJ|sb-mock|fake-anon|Bearer|p256dh|endpoint/i.test(text), tag + ': el detalle muestra algo que parece un secreto')
      check(await noHorizontalScroll(page), tag + ': desborde horizontal')
    } catch (error) {
      await fail(page, tag, error)
    } finally {
      await context.close()
    }
  }
}

const app = await startApp()
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
try {
  // ALERTS_VIEWS="320:light,390:dark" limita las vistas (para repetir solo la que falló).
  const only = process.env.ALERTS_VIEWS ? process.env.ALERTS_VIEWS.split(',') : null
  // ALERTS_SINGLES="moduleUnavailableFlow,technicalDiagnosticFlow" corre solo esos recorridos sueltos (sin las vistas).
  const singles = process.env.ALERTS_SINGLES ? process.env.ALERTS_SINGLES.split(',') : null
  const views = [
    { width: 360, theme: 'light' },
    { width: 320, theme: 'dark' },
    { width: 390, theme: 'light' },
    { width: 320, theme: 'light' },
    { width: 360, theme: 'dark' },
    { width: 390, theme: 'dark' },
    { width: 1366, theme: 'dark' },
    { width: 1366, theme: 'light' },
  ].filter((v) => !singles && (!only || only.includes(`${v.width}:${v.theme}`)))
  for (const view of views) {
    await yellowFlow(browser, view)
    await redFlow(browser, view)
    await consoleFlow(browser, view)
    await reportFlow(browser, view)
    await formFlow(browser, view)
    await quickDrillFlow(browser, view)
    await homeFlow(browser, view)
    await overlayFlow(browser, view)
    await severalAlertsFlow(browser, view)
    await gateFlow(browser, view)
    await gateFirstTapFlow(browser, view)
    process.stdout.write(`  ${view.width}px · ${view.theme}: recorridos completos\n`)
  }
  if (!singles || singles.includes('noAccessFlow')) await noAccessFlow(browser)
  if (!singles || singles.includes('quickDrillDeniedFlow')) await quickDrillDeniedFlow(browser)
  if (!singles || singles.includes('reducedMotionFlow')) await reducedMotionFlow(browser)
  if (!singles || singles.includes('returnAfterLoginFlow')) await returnAfterLoginFlow(browser)
  if (!singles || singles.includes('returnFromBackgroundFlow')) await returnFromBackgroundFlow(browser)
  if (!singles || singles.includes('openedFromPushFlow')) await openedFromPushFlow(browser)
  if (!singles || singles.includes('hungRequestFlow')) await hungRequestFlow(browser)
  if (!singles || singles.includes('moduleUnavailableFlow')) await moduleUnavailableFlow(browser)
  if (!singles || singles.includes('offlineFlow')) await offlineFlow(browser)
  if (!singles || singles.includes('landscapeFlow')) await landscapeFlow(browser)
  if (!singles || singles.includes('soundOptionFlow')) await soundOptionFlow(browser)
  if (!singles || singles.includes('receptionCardFlow')) await receptionCardFlow(browser)
  if (!singles || singles.includes('technicalDiagnosticFlow')) await technicalDiagnosticFlow(browser)
} finally {
  await browser.close()
  app?.kill()
}

console.log(`\nComprobaciones: ${checks}.`)
if (failures.length) {
  console.log(`\nFALLAS (${failures.length}):`)
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
console.log('Sin fallas en los recorridos de Alertas Regionales.')
