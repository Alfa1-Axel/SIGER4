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

async function open(browser, personaId, { width = 360, height = 640, theme = 'light' } = {}) {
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

const app = await startApp()
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
try {
  for (const view of [{ width: 360, theme: 'light' }, { width: 320, theme: 'dark' }, { width: 1366, theme: 'dark' }]) {
    await yellowFlow(browser, view)
    await redFlow(browser, view)
    await consoleFlow(browser, view)
    await reportFlow(browser, view)
    process.stdout.write(`  ${view.width}px · ${view.theme}: recorridos completos\n`)
  }
  await noAccessFlow(browser)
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
