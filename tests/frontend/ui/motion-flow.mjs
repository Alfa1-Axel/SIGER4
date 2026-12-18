// Prueba del sistema de movimiento (tests/frontend/ui): comprueba en un navegador real que el movimiento cumple las reglas de
// frontend/src/styles/motion.css, no solo que el archivo exista:
//   - nada se mueve solo en el contenido común: lo único que corre en bucle es lo que pide atención (el halo y el ícono de una alerta
//     activa) o indica trabajo (indicadores de carga);
//   - toda animación finita dura 420 ms o menos y solo mueve transform y opacity;
//   - los botones responden al toque (se achican al presionar);
//   - con "reducir movimiento" no queda ningún bucle salvo los indicadores de carga (más lentos), no hay pulsos y presionar no mueve;
//   - un campo con error avisa una vez y se detiene.
// No toca ningún servidor real. Corre con: npm run test:motion   (hace falta Google Chrome; ver README.md)
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { installMock } from './mock-supabase/mock.mjs'
import { AUTH } from './mock-supabase/fixtures.mjs'
import { PERSONAS, ROUTES } from './personas.mjs'

const require = createRequire(import.meta.url)
const PORT = 5199
const BASE = `http://localhost:${PORT}`
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; 23078PND5G) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36'
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const route = (name) => {
  const found = ROUTES.find(([n]) => n === name)
  if (!found) throw new Error(`Ruta desconocida: ${name}`)
  return found[1]
}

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

async function open(browser, personaId, { width = 360, height = 800, theme = 'light', reduced = false } = {}) {
  const persona = PERSONAS[personaId]
  const mobile = width <= 768
  const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: false, userAgent: mobile ? ANDROID : undefined, locale: 'es-AR', reducedMotion: reduced ? 'reduce' : 'no-preference' })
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
  return { context, page }
}

// Describe cada animación viva: a qué elemento pertenece, si es un bucle, cuánto dura y qué propiedades mueve.
const DESCRIBE = () => {
  const describe = (el) => {
    if (!el) return '?'
    const id = el.id ? `#${el.id}` : ''
    const cls = typeof el.className === 'string' ? el.className.split(/\s+/).filter(Boolean).slice(0, 3).map((c) => `.${c}`).join('') : ''
    return `${el.tagName.toLowerCase()}${id}${cls}`
  }
  return document.getAnimations().map((a) => {
    const effect = a.effect
    const timing = effect?.getTiming?.() ?? {}
    const target = effect?.target ?? null
    const pseudo = effect?.pseudoElement ?? ''
    const properties = new Set()
    for (const frame of effect?.getKeyframes?.() ?? []) for (const key of Object.keys(frame)) if (!['offset', 'easing', 'composite', 'computedOffset'].includes(key)) properties.add(key)
    return {
      kind: a.constructor.name,
      name: a.animationName ?? a.transitionProperty ?? '',
      infinite: timing.iterations === Infinity,
      duration: typeof timing.duration === 'number' ? timing.duration : 0,
      delay: timing.delay ?? 0,
      state: a.playState,
      target: describe(target) + (pseudo ? pseudo : ''),
      closest: target?.closest?.('.ra-alert-card, .ra-overlay, .spinner, .skeleton, .loading-state, .activity-bar, [aria-busy="true"]')?.className?.toString().slice(0, 40) ?? '',
      properties: [...properties],
    }
  })
}

// Lo que sí puede correr en bucle y por qué.
const LOOP_ALLOWED = [
  [/ra-alert-card|ra-halo|ra-icon-pulse|ra-overlay|ra-ov-/, 'halo e ícono de una alerta activa'],
  [/spinner|loading-state|skeleton|activity-bar|aria-busy|spin/, 'indicador de carga'],
]
const isAllowedLoop = (a) => LOOP_ALLOWED.some(([re]) => re.test(`${a.target} ${a.closest} ${a.name}`))

// ---- 1. Con movimiento normal ----
async function normalMotion(browser, personaId, routeName, { width = 360, theme = 'light', waitFor } = {}) {
  const tag = `${personaId} · ${routeName} · ${width}px ${theme}`
  const { context, page } = await open(browser, personaId, { width, theme })
  try {
    await page.goto(BASE + (routeName === 'login' ? '/login' : route(routeName)), { timeout: 30000 })
    if (waitFor) await page.locator(waitFor).first().waitFor({ timeout: 12000 })
    // Las entradas duran menos de medio segundo: pasado un segundo solo deben quedar bucles permitidos.
    await page.waitForTimeout(1200)
    const live = await page.evaluate(DESCRIBE)
    const loops = live.filter((a) => a.infinite)
    const stray = loops.filter((a) => !isAllowedLoop(a))
    check(stray.length === 0, `${tag}: algo se mueve solo sin ser una alerta ni una carga: ${stray.map((a) => `${a.target} (${a.name})`).join(', ')}`)
    const longOnes = live.filter((a) => !a.infinite && a.duration + a.delay > 420)
    check(longOnes.length === 0, `${tag}: animación de más de 420 ms: ${longOnes.map((a) => `${a.target} ${a.name} ${a.duration + a.delay} ms`).join(', ')}`)
    // Las entradas ya terminaron: no debe quedar ninguna transformación aplicada que cree un contexto para los elementos fijos.
    const residual = await page.evaluate(() => [...document.querySelectorAll('main.app-content > *')].filter((el) => getComputedStyle(el).transform !== 'none' && !el.matches('.fab, .fab-menu')).map((el) => el.className).slice(0, 3))
    check(residual.length === 0, `${tag}: el contenido de la pantalla quedó con una transformación aplicada al terminar la entrada: ${residual.join(', ')}`)
    return loops
  } catch (error) {
    failures.push(`${tag}: ${String(error.message).split('\n')[0].slice(0, 160)}`)
    return []
  } finally {
    await context.close()
  }
}

// Las animaciones que arrancan al cargar solo pueden mover transform y opacity.
async function entryProperties(browser) {
  const { context, page } = await open(browser, 'informatica', { width: 360 })
  try {
    // Se observan las animaciones que arrancan durante la carga (las entradas), antes de que terminen.
    await page.addInitScript(() => {
      window.__seen = new Map()
      const sample = () => {
        for (const a of document.getAnimations()) {
          if (a.constructor.name !== 'CSSAnimation') continue
          const props = new Set()
          for (const frame of a.effect?.getKeyframes?.() ?? []) for (const key of Object.keys(frame)) if (!['offset', 'easing', 'composite', 'computedOffset'].includes(key)) props.add(key)
          window.__seen.set(`${a.animationName}`, [...props])
        }
        requestAnimationFrame(sample)
      }
      requestAnimationFrame(sample)
    })
    await page.goto(BASE + route('alertas'), { timeout: 30000 })
    await page.waitForTimeout(1500)
    const seen = await page.evaluate(() => [...window.__seen.entries()])
    check(seen.length > 0, 'movimiento: no se registró ninguna animación de entrada al abrir una pantalla')
    for (const [name, props] of seen) {
      if (/^(spin|skeleton-pulse|activity-slide)$/.test(name)) continue
      const bad = props.filter((p) => !['opacity', 'transform'].includes(p))
      check(bad.length === 0, `movimiento: la animación «${name}» mueve ${bad.join(', ')} (solo transform y opacity)`)
    }
  } catch (error) {
    failures.push(`propiedades: ${String(error.message).split('\n')[0].slice(0, 160)}`)
  } finally {
    await context.close()
  }
}

// ---- 2. Respuesta al toque ----
async function pressFeedback(browser, reduced) {
  const tag = `presionar un botón (${reduced ? 'reducir movimiento' : 'movimiento normal'})`
  const { context, page } = await open(browser, 'informatica', { width: 1366, height: 800, reduced })
  try {
    await page.goto(BASE + route('alertas'), { timeout: 30000 })
    const button = page.locator('main a.btn.btn-primary').first()
    await button.waitFor()
    await page.waitForTimeout(900)
    const box = await button.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.waitForTimeout(400)
    const pressed = await button.evaluate((el) => getComputedStyle(el).transform)
    await page.mouse.up({ button: 'left' }).catch(() => undefined)
    // "none" y la matriz identidad (escala 1) significan lo mismo: el botón no se mueve.
    const still = pressed === 'none' || pressed === 'matrix(1, 0, 0, 1, 0, 0)'
    if (reduced) check(still, `${tag}: el botón se movió al presionar (${pressed})`)
    else check(!still, `${tag}: el botón no responde al toque (sin cambio de escala al presionar)`)
  } catch (error) {
    failures.push(`${tag}: ${String(error.message).split('\n')[0].slice(0, 160)}`)
  } finally {
    await context.close()
  }
}

// ---- 3. Reducir movimiento ----
async function reducedMotion(browser, personaId, routeName, { width = 360, waitFor } = {}) {
  const tag = `reducir movimiento · ${personaId} · ${routeName} · ${width}px`
  const { context, page } = await open(browser, personaId, { width, reduced: true })
  try {
    await page.goto(BASE + route(routeName), { timeout: 30000 })
    if (waitFor) await page.locator(waitFor).first().waitFor({ timeout: 12000 })
    await page.waitForTimeout(1200)
    const live = await page.evaluate(DESCRIBE)
    const loops = live.filter((a) => a.infinite)
    const bad = loops.filter((a) => !/spinner|loading-state|aria-busy|spin/.test(`${a.target} ${a.closest} ${a.name}`))
    check(bad.length === 0, `${tag}: queda un bucle activo que no es un indicador de carga: ${bad.map((a) => `${a.target} (${a.name})`).join(', ')}`)
    const pulses = await page.evaluate(() => [...document.querySelectorAll('.ra-alert-card')].map((el) => getComputedStyle(el, '::before').display))
    check(pulses.every((d) => d === 'none'), `${tag}: el halo de la alerta sigue visible (${pulses.join(',')})`)
    const moving = live.filter((a) => !a.infinite && a.duration > 1)
    check(moving.length === 0, `${tag}: una animación dura más de 1 ms: ${moving.map((a) => `${a.target} ${a.name} ${a.duration} ms`).join(', ')}`)
    const tokens = await page.evaluate(() => ({ normal: getComputedStyle(document.documentElement).getPropertyValue('--dur-normal').trim(), shift: getComputedStyle(document.documentElement).getPropertyValue('--motion-shift').trim() }))
    check(/^0\.01ms$/.test(tokens.normal) && tokens.shift === '0px', `${tag}: los tokens de movimiento no se anulan (--dur-normal=${tokens.normal}, --motion-shift=${tokens.shift})`)
  } catch (error) {
    failures.push(`${tag}: ${String(error.message).split('\n')[0].slice(0, 160)}`)
  } finally {
    await context.close()
  }
}

// ---- 4. Campo con error ----
async function invalidField(browser) {
  const tag = 'campo con error'
  const { context, page } = await open(browser, 'informatica', { width: 360 })
  try {
    await page.goto(BASE + route('usuarios'), { timeout: 30000 })
    await page.waitForTimeout(800)
    const result = await page.evaluate(async () => {
      const input = document.querySelector('main input')
      if (!input) return { skipped: true }
      input.setAttribute('aria-invalid', 'true')
      await new Promise((r) => setTimeout(r, 60))
      const anims = input.getAnimations().map((a) => ({ name: a.animationName, infinite: a.effect.getTiming().iterations === Infinity, duration: a.effect.getTiming().duration }))
      await new Promise((r) => setTimeout(r, 600))
      return { anims, after: input.getAnimations().length }
    })
    if (result.skipped) return
    check(result.anims.some((a) => a.name === 'motion-shake' && !a.infinite && a.duration <= 420), `${tag}: no se sacude una vez al marcarse con error (${JSON.stringify(result.anims)})`)
    check(result.after === 0, `${tag}: la sacudida sigue corriendo después de terminar`)
  } catch (error) {
    failures.push(`${tag}: ${String(error.message).split('\n')[0].slice(0, 160)}`)
  } finally {
    await context.close()
  }
}

const app = await startApp()
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
try {
  console.log('  contenido común sin movimiento propio')
  for (const [persona, name, opts] of [
    ['integrante', 'panel', {}],
    ['informatica', 'cuarteles', {}],
    ['informatica', 'usuarios', {}],
    ['informatica', 'inventario', {}],
    ['informatica', 'calendario', { width: 1366 }],
    ['informatica', 'ajustes', {}],
    ['informatica', 'auditoria', { theme: 'dark' }],
  ]) {
    const loops = await normalMotion(browser, persona, name, opts)
    check(loops.length === 0 || loops.every(isAllowedLoop), `${persona} · ${name}: bucle no permitido`)
  }
  console.log('  alertas: lo único que pulsa')
  const loopsHome = await normalMotion(browser, 'coordinador_regional', 'panel', { waitFor: '.ra-alert-card.is-red' })
  check(loopsHome.some((a) => /ra-alert-card/.test(a.target)), 'coordinador · Inicio: la alerta roja no tiene su halo (debe ser lo único que pulsa)')
  await normalMotion(browser, 'coordinador_regional', 'panel', { width: 1366, theme: 'dark', waitFor: '.ra-alert-card.is-red' })
  await normalMotion(browser, 'receptor_roja', 'panel', { waitFor: '[role=alertdialog]' })
  console.log('  propiedades animadas')
  await entryProperties(browser)
  console.log('  respuesta al toque')
  await pressFeedback(browser, false)
  await pressFeedback(browser, true)
  console.log('  reducir movimiento')
  await reducedMotion(browser, 'coordinador_regional', 'panel', { waitFor: '.ra-alert-card.is-red' })
  await reducedMotion(browser, 'receptor_roja', 'panel', { waitFor: '[role=alertdialog]' })
  await reducedMotion(browser, 'informatica', 'cuarteles')
  await reducedMotion(browser, 'informatica', 'alertas', { width: 1366 })
  console.log('  campo con error')
  await invalidField(browser)
} finally {
  await browser.close()
  app.kill()
}

console.log(`\nComprobaciones: ${checks}.`)
if (failures.length) {
  console.log(`\n${failures.length} FALLAS:\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
console.log('Sin fallas en el sistema de movimiento.')
