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
// ---- Menú lateral de escritorio: columna de íconos que se expande sobre el contenido (mouse, teclado y toque) ----
async function railMenuFlow(browser) {
  const tag = 'menú de escritorio'
  const { context, page } = await open(browser, 'coordinador_regional', { width: 1366, height: 800 })
  try {
    await page.goto(BASE + '/panel', { timeout: 30000 })
    const aside = page.locator('.app-sidebar')
    await aside.waitFor({ timeout: 10000 })
    await page.locator('.sidebar-link').first().waitFor({ timeout: 10000 })
    await page.waitForTimeout(500)
    const widthOf = () => aside.evaluate((el) => Math.round(el.getBoundingClientRect().width))
    const contentLeft = () => page.locator('.app-content').evaluate((el) => Math.round(el.getBoundingClientRect().left))
    const expanded = () => aside.getAttribute('data-expanded')
    check((await widthOf()) === 64 && (await expanded()) === 'false', tag + ': en reposo debe ser una columna de 64 px (' + (await widthOf()) + ')')
    check((await page.locator('.sidebar-link-label').first().evaluate((el) => getComputedStyle(el).visibility)) === 'hidden', tag + ': en reposo el texto de las opciones debe estar oculto')
    const left0 = await contentLeft()
    // Nombre accesible y tooltip aunque el texto no se vea.
    const links = await page.locator('.sidebar-link').evaluateAll((els) => els.map((el) => ({ name: el.getAttribute('aria-label'), title: el.getAttribute('title') })))
    check(links.length >= 6 && links.every((l) => l.name && l.title), tag + ': cada opción debe tener nombre accesible y tooltip (' + JSON.stringify(links.slice(0, 2)) + ')')
    // Contador real: la persona tiene convocatorias abiertas; el número sale de los datos.
    const badge = await page.locator('.sidebar-link[href="/alertas-regionales"] .sidebar-badge').first().innerText().catch(() => null)
    check(badge !== null && Number(badge) > 0, tag + ': Alertas Regionales no muestra el contador real (' + badge + ')')
    // Abre al entrar el puntero, sin desplazar el panel principal.
    await page.mouse.move(20, 300)
    await page.waitForTimeout(350)
    check((await expanded()) === 'true' && (await widthOf()) === 240, tag + ': al entrar el puntero debe abrirse a 240 px (' + (await widthOf()) + ')')
    check((await contentLeft()) === left0, tag + ': el panel principal se desplazó al abrir el menú (' + left0 + ' → ' + (await contentLeft()) + ')')
    check((await page.locator('.sidebar-link-label').first().evaluate((el) => getComputedStyle(el).visibility)) === 'visible', tag + ': abierto, el texto debe verse')
    // Pasar entre opciones no lo cierra.
    for (const y of [160, 240, 330, 410]) {
      await page.mouse.move(120, y)
      await page.waitForTimeout(60)
    }
    await page.waitForTimeout(300)
    check((await expanded()) === 'true', tag + ': pasar entre opciones lo cerró')
    // Cerrar: espera 90 ms y cierra; si el puntero vuelve antes, no cierra.
    await page.mouse.move(900, 400)
    await page.waitForTimeout(30)
    await page.mouse.move(120, 300)
    await page.waitForTimeout(450)
    check((await expanded()) === 'true', tag + ': volver el puntero en 30 ms no canceló el cierre')
    await page.mouse.move(900, 400)
    const t0 = Date.now()
    let closedAfter = null
    while (Date.now() - t0 < 1000) {
      if ((await expanded()) === 'false') {
        closedAfter = Date.now() - t0
        break
      }
      await page.waitForTimeout(10)
    }
    check(closedAfter !== null && closedAfter >= 80 && closedAfter <= 450, tag + ': el cierre debe esperar ~90 ms y terminar pronto (' + closedAfter + ' ms)')
    await page.waitForTimeout(350)
    check((await widthOf()) === 64, tag + ': cerrado debe volver a 64 px (' + (await widthOf()) + ')')
    // Teclado: con el foco adentro se abre y se mantiene; Escape cierra.
    await page.mouse.move(900, 600)
    await page.focus('.sidebar-brand')
    await page.keyboard.press('Tab')
    await page.waitForTimeout(350)
    check((await expanded()) === 'true', tag + ': con el foco del teclado adentro debe abrirse')
    await page.mouse.move(900, 600)
    await page.waitForTimeout(400)
    check((await expanded()) === 'true', tag + ': mientras el foco del teclado esté adentro debe seguir abierto')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(350)
    check((await expanded()) === 'false', tag + ': Escape debe cerrarlo')
    // Indicador de la ruta activa.
    const indicator = await page.locator('.sidebar-link.active').first().evaluate((el) => {
      const s = getComputedStyle(el, '::before')
      return { width: s.width, background: s.backgroundColor, animation: s.animationName }
    })
    check(indicator.width === '3px' && /nav-indicator/.test(indicator.animation), tag + ': la ruta activa debe tener su indicador animado (' + JSON.stringify(indicator) + ')')
  } catch (error) {
    failures.push(tag + ': ' + String(error.message).split('\n')[0].slice(0, 200))
  } finally {
    await context.close()
  }
  // Sin contador cuando no hay nada real que contar; con las animaciones apagadas el cambio es inmediato.
  const quiet = await open(browser, 'integrante', { width: 1366, height: 800 })
  try {
    await quiet.context.addInitScript(() => { try { localStorage.setItem('siger4-motion', 'off') } catch { /* sin almacenamiento */ } })
    await quiet.page.goto(BASE + '/panel', { timeout: 30000 })
    await quiet.page.locator('.sidebar-link').first().waitFor({ timeout: 10000 })
    check((await quiet.page.locator('.sidebar-badge').count()) === 0, tag + ': una persona sin pendientes no debe ver contadores')
    await quiet.page.mouse.move(20, 300)
    await quiet.page.waitForTimeout(80)
    const w = await quiet.page.locator('.app-sidebar').evaluate((el) => Math.round(el.getBoundingClientRect().width))
    check(w === 240, tag + ' sin animaciones: debe abrir de inmediato (' + w + ')')
  } catch (error) {
    failures.push(tag + ' (sin contador/sin animaciones): ' + String(error.message).split('\n')[0].slice(0, 200))
  } finally {
    await quiet.context.close()
  }
  // Pantalla táctil ancha (tableta): se abre con un toque y se cierra al tocar afuera; no depende del hover.
  const tablet = await browser.newContext({ viewport: { width: 1024, height: 768 }, isMobile: true, hasTouch: true, userAgent: ANDROID, locale: 'es-AR' })
  tablet.setDefaultTimeout(8000)
  const persona = PERSONAS.integrante
  await installMock(tablet, { who: persona.who, mutate: persona.mutate, alerts: persona.alerts, v70: true, v71: true, v73: true, v80: true, mapRls: true })
  await tablet.addInitScript(({ s }) => { try { localStorage.setItem('sb-mock-auth-token', JSON.stringify(s)) } catch { /* sin almacenamiento */ } }, { s: sessionFor(persona.who) })
  const tpage = await tablet.newPage()
  try {
    await tpage.goto(BASE + '/panel', { timeout: 30000 })
    const toggle = tpage.locator('.sidebar-rail-toggle')
    await toggle.waitFor({ timeout: 10000 })
    check((await tpage.locator('.app-sidebar').getAttribute('data-expanded')) === 'false', tag + ' táctil: debe empezar angosto')
    await toggle.tap()
    await tpage.waitForTimeout(400)
    check((await tpage.locator('.app-sidebar').getAttribute('data-expanded')) === 'true', tag + ' táctil: un toque debe abrirlo')
    await tpage.touchscreen.tap(700, 400)
    await tpage.waitForTimeout(400)
    check((await tpage.locator('.app-sidebar').getAttribute('data-expanded')) === 'false', tag + ' táctil: tocar afuera debe cerrarlo')
  } catch (error) {
    failures.push(tag + ' táctil: ' + String(error.message).split('\n')[0].slice(0, 200))
  } finally {
    await tablet.close()
  }
}

// ---- Barra inferior del celular ----
async function bottomNavFlow(browser) {
  const tag = 'barra inferior'
  // Lo que cada perfil ve, en el orden de prioridad (lib/sidebarMenu.ts): Alertas solo con acceso al módulo; en el modo departamento
  // pasan al frente Agenda y Archivos.
  const EXPECTED = {
    integrante: ['Inicio', 'Deptos.', 'Cuarteles', 'Mapa', 'Más'],
    coordinador_regional: ['Inicio', 'Alertas', 'Deptos.', 'Cuarteles', 'Más'],
    miembro_depto: ['Inicio', 'Deptos.', 'Agenda', 'Archivos', 'Más'],
  }
  for (const personaId of Object.keys(EXPECTED)) {
    const { context, page } = await open(browser, personaId, { width: 390, height: 844 })
    try {
      await page.goto(BASE + '/panel', { timeout: 30000 })
      const bar = page.locator('.bottom-nav')
      await bar.waitFor({ timeout: 10000 })
      await page.locator('.bottom-nav-link').nth(2).waitFor({ timeout: 10000 })
      await page.waitForTimeout(600)
      const links = await page.locator('.bottom-nav-link').evaluateAll((els) => els.map((el) => ({ label: el.querySelector('.bottom-nav-label')?.textContent, active: el.classList.contains('active'), h: Math.round(el.getBoundingClientRect().height), name: el.getAttribute('aria-label') })))
      check(links.length === 5 && links[4].label === 'Más', tag + ' (' + personaId + '): debe tener cuatro destinos y «Más» (' + JSON.stringify(links.map((l) => l.label)) + ')')
      check(links.every((l) => l.h >= 44 && l.name), tag + ' (' + personaId + '): cada destino debe medir 44 px o más y tener nombre accesible')
      check(links[0].active && links.filter((l) => l.active).length === 1, tag + ' (' + personaId + '): en Inicio debe estar marcado solo Inicio')
      check(links.map((l) => l.label).join('|') === EXPECTED[personaId].join('|'), tag + ' (' + personaId + '): destinos esperados ' + EXPECTED[personaId].join(', ') + ' y se ven ' + links.map((l) => l.label).join(', '))
      // No tapa el contenido ni se sale de la pantalla; respeta el área segura (está dentro de la columna).
      const geo = await page.evaluate(() => {
        const nav = document.querySelector('.bottom-nav').getBoundingClientRect()
        const content = document.querySelector('.app-content').getBoundingClientRect()
        const footer = document.querySelector('.app-footer').getBoundingClientRect()
        return { navTop: nav.top, navBottom: nav.bottom, contentBottom: content.bottom, footerBottom: footer.bottom, vh: window.innerHeight }
      })
      check(geo.contentBottom <= geo.navTop + 0.5 && geo.footerBottom <= geo.navTop + 0.5 && geo.navBottom <= geo.vh + 0.5, tag + ' (' + personaId + '): la barra tapa el contenido o se sale (' + JSON.stringify(geo) + ')')
      if (personaId !== 'integrante') continue
      // Destino activo al navegar; «Más» marcado en una pantalla que no está entre los cuatro.
      await page.locator('.bottom-nav-link', { hasText: 'Cuarteles' }).tap()
      await page.waitForURL('**/cuarteles', { timeout: 8000 })
      const marked = await page.waitForFunction(() => document.querySelector('.bottom-nav-link.active .bottom-nav-label')?.textContent === 'Cuarteles', null, { timeout: 4000 }).then(() => true, () => false)
      check(marked, tag + ': Cuarteles debe quedar marcado al entrar')
      await page.goto(BASE + '/escuela', { timeout: 30000 })
      await page.locator('.bottom-nav-link').nth(2).waitFor({ timeout: 10000 })
      check((await page.locator('.bottom-nav-link.active .bottom-nav-label').allInnerTexts()).join() === 'Más', tag + ': en Escuela debe quedar marcado «Más»')
      await page.locator('.bottom-nav-link', { hasText: 'Más' }).tap()
      await page.locator('.app-sidebar.open').waitFor({ timeout: 4000 })
      check(await page.locator('.app-sidebar.open').count() === 1, tag + ': «Más» debe abrir el menú completo')
      await page.locator('.sidebar-close-button').tap()
      // Con el teclado: al escribir en un campo la barra se oculta y vuelve al salir.
      await page.goto(BASE + '/cuarteles', { timeout: 30000 })
      const input = page.locator('main .search-input input').first()
      await input.waitFor({ timeout: 10000 })
      await input.tap()
      await page.waitForTimeout(300)
      check((await bar.evaluate((el) => getComputedStyle(el).display)) === 'none', tag + ': al escribir con el teclado del celular la barra debe ocultarse')
      await page.locator('main h1, main .page-title').first().tap().catch(() => undefined)
      await page.evaluate(() => document.activeElement?.blur())
      await page.waitForTimeout(300)
      check((await bar.evaluate((el) => getComputedStyle(el).display)) !== 'none', tag + ': al dejar el campo la barra debe volver')
    } catch (error) {
      failures.push(tag + ' (' + personaId + '): ' + String(error.message).split('\n')[0].slice(0, 200))
    } finally {
      await context.close()
    }
  }
}

// ---- Panel lateral de detalle en las listas (escritorio) y regreso al elemento (celular) ----
async function detailPanelFlow(browser) {
  const tag = 'panel de detalle'
  for (const [route, rowSelector, search] of [['/cuarteles', 'a.card-solid[data-list-item]', 'main .search-input input'], ['/usuarios', 'a.row-item[data-list-item]', 'main .search-input input']]) {
    const { context, page } = await open(browser, 'informatica', { width: 1440, height: 900 })
    try {
      await page.goto(BASE + route, { timeout: 30000 })
      const rows = page.locator(rowSelector)
      await rows.nth(1).waitFor({ timeout: 10000 })
      const total = await rows.count()
      check(total >= 2, tag + ' ' + route + ': hacen falta al menos dos filas (' + total + ')')
      const panel = page.locator('[data-testid=detail-panel]')
      check((await panel.count()) === 0, tag + ' ' + route + ': no debe haber panel antes de elegir una fila')
      // Con un filtro aplicado: el panel no lo pierde.
      const firstText = (await rows.first().locator('h3, .u-fw-600').first().innerText()).trim()
      await page.locator(search).fill(firstText.slice(0, 4))
      await page.waitForTimeout(200)
      const filteredCount = await rows.count()
      const startUrl = page.url()
      const id = await rows.first().getAttribute('data-list-item')
      const href = await rows.first().getAttribute('href')
      await rows.first().click()
      await panel.waitFor({ timeout: 4000 })
      check(page.url().includes('ver=' + id) && !/\/(cuarteles|usuarios)\/[^?]/.test(new URL(page.url()).pathname), tag + ' ' + route + ': el clic debe abrir el panel sin salir de la lista (' + page.url() + ')')
      check((await rows.first().getAttribute('aria-current')) === 'true', tag + ' ' + route + ': la fila abierta debe marcarse (aria-current)')
      check((await panel.locator('a.btn-primary').getAttribute('href')) === href, tag + ' ' + route + ': el panel debe llevar a la ficha completa (' + (await panel.locator('a.btn-primary').getAttribute('href')) + ' vs ' + href + ')')
      check((await page.locator(search).inputValue()) === firstText.slice(0, 4) && (await rows.count()) === filteredCount, tag + ' ' + route + ': abrir el panel no debe perder el filtro')
      const focused = await page.evaluate(() => document.activeElement?.className ?? '')
      check(/detail-panel-title/.test(focused), tag + ' ' + route + ': el foco debe pasar al título del panel (' + focused + ')')
      // Escape cierra y el foco vuelve a la fila.
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'detached', timeout: 4000 })
      check((await page.evaluate(() => document.activeElement?.getAttribute('data-list-item'))) === id, tag + ' ' + route + ': al cerrar con Escape el foco debe volver a la fila')
      // Atrás cierra el panel (y no sale de la lista); Adelante lo reabre.
      await rows.first().click()
      await panel.waitFor({ timeout: 4000 })
      await page.goBack()
      await panel.waitFor({ state: 'detached', timeout: 4000 })
      check(page.url() === startUrl, tag + ' ' + route + ': Atrás debe volver a la lista sin panel (' + page.url() + ')')
      await page.goForward()
      await panel.waitFor({ timeout: 4000 })
      // Pasar de una fila a otra reemplaza (no apila) y cambia el contenido.
      await page.locator(search).fill('')
      await page.waitForTimeout(200)
      await rows.nth(1).click()
      await page.waitForFunction((other) => new URL(location.href).searchParams.get('ver') === other, await rows.nth(1).getAttribute('data-list-item'))
      check((await panel.count()) === 1, tag + ' ' + route + ': debe haber un solo panel al cambiar de fila')
      // Con un modificador el enlace actúa como enlace: abre la ficha completa en lugar del panel.
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'detached', timeout: 4000 })
      await page.goBack().catch(() => undefined)
      await page.goto(BASE + route, { timeout: 30000 })
      await rows.nth(1).waitFor({ timeout: 10000 })
      const target = await rows.first().getAttribute('href')
      await rows.first().click({ modifiers: ['Shift'] }).catch(() => undefined)
      await page.waitForTimeout(400)
      check((await page.locator('[data-testid=detail-panel]').count()) === 0, tag + ' ' + route + ': con Mayús no debe abrir el panel (' + target + ')')
      // Dirección directa con ?ver=: abre el panel y deja la fila a la vista; una dirección inventada no abre nada.
      await page.goto(BASE + route + '?ver=' + id, { timeout: 30000 })
      await panel.waitFor({ timeout: 10000 })
      await page.goto(BASE + route + '?ver=no-existe', { timeout: 30000 })
      await rows.first().waitFor({ timeout: 10000 })
      check((await page.locator('[data-testid=detail-panel]').count()) === 0, tag + ' ' + route + ': una dirección inventada no debe abrir un panel')
    } catch (error) {
      failures.push(tag + ' ' + route + ': ' + String(error.message).split('\n')[0].slice(0, 200))
    } finally {
      await context.close()
    }
    // Celular: sin panel; la ficha es la pantalla completa y al volver la lista queda en el elemento de origen.
    const mobile = await open(browser, 'informatica', { width: 390, height: 844 })
    try {
      await mobile.page.goto(BASE + route, { timeout: 30000 })
      const rows = mobile.page.locator(rowSelector)
      await rows.nth(1).waitFor({ timeout: 10000 })
      const count = await rows.count()
      const last = rows.nth(count - 1)
      const lastId = await last.getAttribute('data-list-item')
      await last.scrollIntoViewIfNeeded()
      await last.tap()
      await mobile.page.waitForURL((url) => new URL(url).pathname !== route, { timeout: 8000 })
      check((await mobile.page.locator('[data-testid=detail-panel]').count()) === 0, tag + ' ' + route + ' celular: no debe haber panel')
      await mobile.page.goBack()
      await rows.nth(1).waitFor({ timeout: 10000 })
      await mobile.page.waitForTimeout(500)
      const visible = await mobile.page.evaluate((wanted) => {
        const el = Array.from(document.querySelectorAll('[data-list-item]')).find((node) => node.getAttribute('data-list-item') === wanted)
        if (!el) return null
        const box = el.getBoundingClientRect()
        return { top: box.top, bottom: box.bottom, vh: window.innerHeight, focused: document.activeElement === el }
      }, lastId)
      check(visible !== null && visible.top >= 0 && visible.bottom <= visible.vh, tag + ' ' + route + ' celular: al volver, la lista debe dejar a la vista el elemento de origen (' + JSON.stringify(visible) + ')')
    } catch (error) {
      failures.push(tag + ' ' + route + ' celular: ' + String(error.message).split('\n')[0].slice(0, 200))
    } finally {
      await mobile.context.close()
    }
  }
}

// ---- Estados de error: un fallo de red no se confunde con «vacío» ni deja la pantalla cargando para siempre ----
async function loadErrorFlow(browser) {
  const tag = 'error de carga'
  const stationPath = ROUTES.find(([name]) => name === 'cuartel-otro')[1]
  for (const [name, path, pattern, calm] of [
    ['escuela', '/escuela', /\/rest\/v1\/courses/, 'Todavía no hay cursos cargados'],
    ['ficha de cuartel', stationPath, /\/rest\/v1\/vehicles/, 'No encontramos ese cuartel'],
  ]) {
    const { context, page } = await open(browser, 'informatica', { width: 390, height: 844 })
    try {
      let failing = true
      await context.route(pattern, (route) => (failing ? route.abort('failed') : route.fallback()))
      await page.goto(BASE + path, { timeout: 30000 })
      const alert = page.locator('.app-content [role=alert]', { hasText: 'No hay conexión' })
      await alert.waitFor({ timeout: 15000 })
      const body = await page.locator('.app-content').innerText()
      check(!body.includes(calm), tag + ' (' + name + '): el fallo se muestra como si no hubiera datos («' + calm + '»)')
      check(!/Cargando/.test(body), tag + ' (' + name + '): sigue diciendo «Cargando» después del fallo')
      check((await alert.getByRole('button', { name: 'Reintentar' }).count()) === 1, tag + ' (' + name + '): falta el botón Reintentar')
      failing = false
      await alert.getByRole('button', { name: 'Reintentar' }).click()
      await page.waitForFunction(() => !document.querySelector('.app-content [role=alert]'), null, { timeout: 15000 })
      const after = await page.locator('.app-content').innerText()
      check(!after.includes('No hay conexión') && after.trim().length > 40, tag + ' (' + name + '): al reintentar con red debe mostrar el contenido (' + after.slice(0, 80).replace(/\s+/g, ' ') + ')')
    } catch (error) {
      failures.push(tag + ' (' + name + '): ' + String(error.message).split('\n')[0].slice(0, 200))
    } finally {
      await context.close()
    }
  }
}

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
  if (wanted('rail')) {
    console.log('  menú de escritorio (columna de íconos)')
    await railMenuFlow(browser)
  }
  if (wanted('bottom')) {
    console.log('  barra inferior del celular')
    await bottomNavFlow(browser)
  }
  if (wanted('detalle')) {
    console.log('  panel lateral de detalle')
    await detailPanelFlow(browser)
  }
  if (wanted('errores')) {
    console.log('  estados de error de carga')
    await loadErrorFlow(browser)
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
