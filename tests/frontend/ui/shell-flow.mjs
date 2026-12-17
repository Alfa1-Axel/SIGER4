// Recorridos del armazón de la aplicación (tests/frontend/ui): encabezado, menú lateral y estados de carga. No miran que la pantalla
// abra, sino que el armazón se comporte bien cuando el contenido llega después de montarse (permisos, indicador de alerta, datos):
//   - el título del encabezado nunca queda recortado con puntos suspensivos: o entra en la primera fila o pasa a la segunda, y la
//     decisión es estable (no alterna entre una fila y dos);
//   - el ítem activo del menú lateral queda a la vista aunque la lista de ítems se complete después de montarse el menú;
//   - las listas muestran un esqueleto (no un círculo girando) mientras cargan, con el texto para el lector de pantalla, y no
//     provocan desborde;
//   - toda clase de utilidad (u-*) que usa una pantalla tiene su regla en styles/utilities.css;
//   - la barra de estado del teléfono (theme-color) acompaña al tema: toma el color del encabezado en el ingreso y dentro de la
//     aplicación, y cambia al alternar entre claro y oscuro.
// No toca ningún servidor real. Corre con: npm run test:shell   (hace falta Google Chrome; ver README.md)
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

async function open(browser, personaId, { width, height, theme = 'light', delay } = {}) {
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
  // Demora controlada de las respuestas (se enciende después de montar el armazón): permite ver el estado de carga.
  const slow = { on: false }
  if (delay) {
    await context.route(/mock\.supabase\.local\/(rest|rpc|functions)\//, async (r) => {
      if (slow.on) await new Promise((res) => setTimeout(res, delay))
      await r.fallback()
    })
  }
  const page = await context.newPage()
  page.on('dialog', (d) => d.dismiss().catch(() => undefined))
  return { context, page, slow }
}

const settle = (page, ms = 2600) => page.waitForTimeout(ms)

// ---- 1. Título del encabezado en el celular ----
async function headerTitleFlow(browser, width) {
  // Títulos largos y cortos, con el indicador de alerta y el contador de notificaciones llegando después de montarse.
  const routes = ['panel', 'cuarteles', 'alertas', 'departamento', 'usuarios', 'ajustes', 'auditoria']
  for (const name of routes) {
    for (let pass = 1; pass <= 2; pass++) {
      const tag = `encabezado ${width}px ${name} (${pass}/2)`
      const { context, page } = await open(browser, 'informatica', { width, height: 800 })
      try {
        await page.goto(BASE + route(name), { timeout: 30000 })
        await page.locator('.app-header-title').waitFor()
        await settle(page)
        const state = await page.evaluate(
          () =>
            new Promise((resolve) => {
              const header = document.querySelector('.app-header')
              const title = document.querySelector('.app-header-title')
              const range = document.createRange()
              range.selectNodeContents(title)
              const cut = range.getBoundingClientRect().width > title.getBoundingClientRect().width + 0.5
              const stacked = header.classList.contains('app-header--stacked')
              let flips = 0
              const observer = new MutationObserver(() => {
                flips++
              })
              observer.observe(header, { attributes: true, attributeFilter: ['class'] })
              setTimeout(() => {
                observer.disconnect()
                resolve({ cut, stacked, flips, text: title.textContent })
              }, 1500)
            }),
        )
        check(!state.cut, `${tag}: el título «${state.text}» quedó recortado con puntos suspensivos`)
        check(state.flips === 0, `${tag}: el encabezado siguió cambiando de una a dos filas después de acomodarse (${state.flips} cambios)`)
      } catch (error) {
        failures.push(`${tag}: ${String(error.message).split('\n')[0].slice(0, 160)}`)
      } finally {
        await context.close()
      }
    }
  }
}

// ---- 2. Ítem activo del menú lateral a la vista ----
async function sidebarFlow(browser, width, height) {
  for (const name of ['ajustes', 'notificaciones', 'auditoria', 'usuarios', 'reportes', 'inventario']) {
    const tag = `menú ${width}×${height} ${name}`
    const { context, page } = await open(browser, 'informatica', { width, height })
    try {
      await page.goto(BASE + route(name), { timeout: 30000 })
      await page.locator('.sidebar-nav .sidebar-link.active').waitFor({ timeout: 8000 })
      await settle(page, 2200)
      const visible = await page.evaluate(() => {
        const nav = document.querySelector('.sidebar-nav')
        const active = nav?.querySelector('.sidebar-link.active')
        if (!nav || !active) return { ok: false, why: 'sin ítem activo' }
        const n = nav.getBoundingClientRect()
        const a = active.getBoundingClientRect()
        return { ok: a.top >= n.top - 0.5 && a.bottom <= n.bottom + 0.5, why: `ítem ${Math.round(a.top)}-${Math.round(a.bottom)} dentro de ${Math.round(n.top)}-${Math.round(n.bottom)}` }
      })
      check(visible.ok, `${tag}: el ítem activo no queda a la vista (${visible.why})`)
    } catch (error) {
      failures.push(`${tag}: ${String(error.message).split('\n')[0].slice(0, 160)}`)
    } finally {
      await context.close()
    }
  }
}

// ---- 3. Esqueleto de carga de las listas ----
async function skeletonFlow(browser, width, theme) {
  for (const [name, link, heading] of [['cuarteles', 'Cuarteles', /Cargando cuarteles/], ['usuarios', 'Usuarios', /Cargando usuarios/]]) {
    const tag = `esqueleto ${width}px ${theme} ${name}`
    const { context, page, slow } = await open(browser, 'informatica', { width, height: width <= 360 ? 800 : 860, theme, delay: 1600 })
    try {
      await page.goto(BASE + '/panel', { timeout: 30000 })
      await page.locator('.app-header-title').waitFor()
      await settle(page, 1800)
      slow.on = true
      if (width <= 768) await page.locator('.hamburger-button').click()
      await page.locator(`.app-sidebar a.sidebar-link:has-text("${link}")`).first().click()
      const skeleton = page.locator('.skeleton-list')
      await skeleton.waitFor({ state: 'visible', timeout: 6000 })
      const info = await page.evaluate(() => {
        const list = document.querySelector('.skeleton-list')
        const label = list?.querySelector('.sr-only')?.textContent ?? ''
        return {
          role: list?.getAttribute('role'),
          label,
          rows: list?.querySelectorAll('.skeleton-row').length ?? 0,
          hiddenFromReader: list?.querySelector('.skeleton-rows')?.getAttribute('aria-hidden'),
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          spinner: document.querySelectorAll('main .loading-state').length,
        }
      })
      check(info.role === 'status', `${tag}: el esqueleto no se anuncia como estado (role=${info.role})`)
      check(heading.test(info.label), `${tag}: el esqueleto no dice qué está cargando («${info.label}»)`)
      check(info.rows >= 3, `${tag}: el esqueleto no tiene forma de lista (${info.rows} filas)`)
      check(info.hiddenFromReader === 'true', `${tag}: las barras de relleno no se ocultan al lector de pantalla`)
      check(info.overflow <= 1, `${tag}: el esqueleto provoca desborde horizontal`)
      check(info.spinner === 0, `${tag}: junto al esqueleto sigue un círculo de carga`)
      await skeleton.waitFor({ state: 'detached', timeout: 12000 })
      check((await page.locator('main .card-solid, main .card, main .row-list, main .row-item, main .list-item').count()) > 0, `${tag}: al terminar de cargar no aparece la lista`)
    } catch (error) {
      failures.push(`${tag}: ${String(error.message).split('\n')[0].slice(0, 160)}`)
    } finally {
      await context.close()
    }
  }
}

// ---- 4. Clases de utilidad con su regla ----
async function utilityClassesFlow(browser) {
  const { context, page } = await open(browser, 'informatica', { width: 1366, height: 860 })
  try {
    const defined = new Set()
    const css = await page.request.get(`${BASE}/src/styles/utilities.css`).then((r) => r.text()).catch(() => '')
    for (const match of css.matchAll(/\.(u-[\w-]+)\s*\{/g)) defined.add(match[1])
    check(defined.size >= 40, `utilidades: solo se leyeron ${defined.size} reglas de styles/utilities.css`)
    const missing = new Set()
    for (const name of ['panel', 'cuarteles', 'alertas', 'alerta-nueva', 'auditoria', 'usuarios', 'inventario', 'ajustes', 'reportes', 'calendario']) {
      await page.goto(BASE + route(name), { timeout: 30000 })
      await page.locator('.app-header-title').waitFor()
      await page.waitForTimeout(700)
      const used = await page.evaluate(() => [...new Set([...document.querySelectorAll('[class*="u-"]')].flatMap((el) => [...el.classList].filter((c) => /^u-[\w-]+$/.test(c))))])
      for (const cls of used) if (!defined.has(cls)) missing.add(`${cls} (${name})`)
    }
    check(missing.size === 0, `utilidades: clases en uso sin regla: ${[...missing].join(', ')}`)
  } catch (error) {
    failures.push(`utilidades: ${String(error.message).split('\n')[0].slice(0, 160)}`)
  } finally {
    await context.close()
  }
}

// ---- 5. Color de la barra de estado ----
async function statusBarFlow(browser) {
  const read = (page) => page.evaluate(() => ({
    meta: document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? '',
    token: window.getComputedStyle(document.documentElement).getPropertyValue('--color-header-bg').trim(),
    theme: document.documentElement.getAttribute('data-theme'),
  }))
  const seen = {}
  for (const theme of ['light', 'dark']) {
    const tag = `barra de estado · ${theme}`
    const login = await open(browser, 'informatica', { width: 360, height: 800, theme })
    try {
      await login.page.addInitScript(() => localStorage.removeItem('sb-mock-auth-token'))
      await login.page.goto(BASE + '/login', { timeout: 30000 })
      await login.page.locator('.login-title').waitFor()
      const l = await read(login.page)
      check(/^#[0-9a-f]{6}$/i.test(l.token) && l.meta === l.token, `${tag}: en el ingreso la barra no toma el color del encabezado (barra ${l.meta}, encabezado ${l.token})`)
    } catch (error) {
      failures.push(`${tag} (ingreso): ${String(error.message).split('\n')[0].slice(0, 160)}`)
    } finally {
      await login.context.close()
    }
    const app = await open(browser, 'informatica', { width: 360, height: 800, theme })
    try {
      await app.page.goto(BASE + route('panel'), { timeout: 30000 })
      await app.page.locator('.app-header-title').waitFor()
      await app.page.waitForTimeout(600)
      const a = await read(app.page)
      seen[theme] = a.token
      check(a.theme === theme && a.meta === a.token, `${tag}: dentro de la aplicación la barra no toma el color del encabezado (barra ${a.meta}, encabezado ${a.token})`)
      await app.page.getByRole('button', { name: /Cambiar a modo (claro|oscuro)/ }).click()
      await app.page.waitForTimeout(400)
      const b = await read(app.page)
      check(b.theme !== theme && b.meta === b.token && b.token !== a.token, `${tag}: al alternar el tema la barra no cambió (antes ${a.meta}, después ${b.meta}, encabezado ${b.token})`)
    } catch (error) {
      failures.push(`${tag} (aplicación): ${String(error.message).split('\n')[0].slice(0, 160)}`)
    } finally {
      await app.context.close()
    }
  }
  check(seen.light && seen.dark && seen.light !== seen.dark, `barra de estado: el tema claro y el oscuro usan el mismo color (${seen.light} / ${seen.dark})`)
}

// SHELL_ONLY=encabezado,menu,esqueleto,utilidades,barra corre solo esas partes (por defecto, todas).
const only = (process.env.SHELL_ONLY ?? '').split(',').filter(Boolean)
const wanted = (part) => only.length === 0 || only.includes(part)

const app = await startApp()
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
try {
  if (wanted('encabezado')) {
    for (const width of [320, 360, 390]) {
      console.log(`  encabezado ${width}px`)
      await headerTitleFlow(browser, width)
    }
  }
  if (wanted('menu')) {
    for (const [w, h] of [[1366, 768], [1366, 600], [1920, 1080]]) {
      console.log(`  menú lateral ${w}×${h}`)
      await sidebarFlow(browser, w, h)
    }
  }
  if (wanted('esqueleto')) {
    for (const [width, theme] of [[360, 'light'], [360, 'dark'], [1366, 'light'], [1366, 'dark']]) {
      console.log(`  esqueleto ${width}px ${theme}`)
      await skeletonFlow(browser, width, theme)
    }
  }
  if (wanted('utilidades')) {
    console.log('  clases de utilidad')
    await utilityClassesFlow(browser)
  }
  if (wanted('barra')) {
    console.log('  barra de estado')
    await statusBarFlow(browser)
  }
} finally {
  await browser.close()
  app.kill()
}

console.log(`\nComprobaciones: ${checks}.`)
if (failures.length) {
  console.log(`\n${failures.length} FALLAS:\n- ${failures.join('\n- ')}`)
  process.exit(1)
}
console.log('Sin fallas en los recorridos del armazón.')
