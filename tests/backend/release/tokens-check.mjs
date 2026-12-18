// Verificación del sistema visual (`npm run test:release`), sin navegador: lee frontend/src/styles/tokens.css y comprueba, en el tema
// claro y en el oscuro,
//   1. contraste WCAG AA de cada par texto/fondo que usa la aplicación (4.5:1) y de bordes de campos y anillo de foco (3:1);
//   2. que el tema oscuro no use negro puro, que sus fondos sean azul grafito y que se distingan entre sí y de los bordes;
//   3. que los dos temas definan los mismos tokens de color (ninguno queda sin valor en oscuro);
//   4. que todo var(--token) que usan los CSS exista y que no queden colores ni duraciones sueltas en las reglas de los componentes.
// Los contrastes reales de cada pantalla los mide axe en tests/frontend/ui/check.mjs.
import { readFileSync, readdirSync } from 'node:fs'

const dir = new URL('../../../frontend/src/', import.meta.url)
const read = (path) => readFileSync(new URL(path, dir), 'utf8')
const tokensCss = read('styles/tokens.css')

const results = []
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? ' — ' + detail : ''}`)

// ---- Lectura de los tokens
function block(css, selector) {
  const start = css.indexOf(selector + ' {')
  if (start < 0) throw new Error(`no se encontró ${selector} en tokens.css`)
  let depth = 0
  for (let i = css.indexOf('{', start); i < css.length; i += 1) {
    if (css[i] === '{') depth += 1
    if (css[i] === '}') {
      depth -= 1
      if (depth === 0) return css.slice(css.indexOf('{', start) + 1, i)
    }
  }
  throw new Error(`bloque sin cierre: ${selector}`)
}
function declarations(text) {
  const out = {}
  for (const match of text.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[match[1]] = match[2].trim()
  return out
}
const light = declarations(block(tokensCss, ':root'))
const darkOnly = declarations(block(tokensCss, ":root[data-theme='dark']"))
const dark = { ...light, ...darkOnly }

function resolve(theme, name, seen = new Set()) {
  let value = theme[name]
  if (value === undefined || seen.has(name)) return undefined
  seen.add(name)
  const ref = value.match(/^var\((--[\w-]+)\)$/)
  if (ref) return resolve(theme, ref[1], seen)
  return value
}

function parseColor(text) {
  if (!text) return null
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/./g, (c) => c + c) : hex[1]
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 }
  }
  const rgba = text.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/)
  if (rgba) return { r: +rgba[1], g: +rgba[2], b: +rgba[3], a: rgba[4] === undefined ? 1 : +rgba[4] }
  return null
}
const channel = (v) => {
  const s = v / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
const luminance = (c) => 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b)
function ratio(fg, bg) {
  const l1 = luminance(fg)
  const l2 = luminance(bg)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

// ---- Pares que se verifican
const TEXT_ON = {
  '--color-text-primary': ['--color-bg-app', '--color-surface', '--color-surface-raised', '--color-surface-subtle', '--color-surface-hover', '--color-sidebar-bg', '--color-sidebar-hover'],
  '--color-text-secondary': ['--color-bg-app', '--color-surface', '--color-surface-raised', '--color-surface-subtle', '--color-surface-hover', '--color-sidebar-bg'],
  '--color-text-muted': ['--color-bg-app', '--color-surface', '--color-surface-raised', '--color-surface-subtle', '--color-surface-hover', '--color-sidebar-bg'],
  '--color-on-primary': ['--color-primary', '--color-primary-hover'],
  '--color-primary-soft-text': ['--color-primary-soft'],
  '--color-link': ['--color-bg-app', '--color-surface', '--color-surface-subtle'],
  '--color-on-danger': ['--color-danger-fill', '--color-danger-hover'],
  '--color-on-accent': ['--color-accent-fill'],
  '--color-accent': ['--color-bg-app', '--color-surface'],
  '--color-success': ['--color-success-soft', '--color-surface'],
  '--color-warning': ['--color-warning-soft', '--color-surface'],
  '--color-danger': ['--color-danger-soft', '--color-surface', '--color-bg-app'],
  '--color-info': ['--color-info-soft', '--color-surface'],
  '--color-header-fg': ['--color-header-bg'],
  '--color-sidebar-active-fg': ['--color-sidebar-active-bg'],
  '--alert-on-red': ['--alert-red'],
  '--alert-on-yellow': ['--alert-yellow'],
}
const UI_ON = {
  '--color-input-border': ['--color-surface', '--color-bg-app'],
  '--color-focus-ring': ['--color-surface', '--color-bg-app', '--color-header-bg'],
}

for (const [themeName, theme] of [['claro', light], ['oscuro', dark]]) {
  const bad = []
  let pairs = 0
  for (const [map, min] of [[TEXT_ON, 4.5], [UI_ON, 3]]) {
    for (const [fgName, backgrounds] of Object.entries(map)) {
      for (const bgName of backgrounds) {
        // El foco sobre el encabezado solo cuenta si el encabezado es de color propio (en claro va en blanco, ver styles.css).
        if (fgName === '--color-focus-ring' && bgName === '--color-header-bg' && themeName === 'claro') continue
        const fg = parseColor(resolve(theme, fgName))
        const bg = parseColor(resolve(theme, bgName))
        pairs += 1
        if (!fg || !bg) {
          bad.push(`${fgName} sobre ${bgName}: no se pudo leer el color`)
          continue
        }
        const value = ratio(fg, bg)
        if (value < min) bad.push(`${fgName} sobre ${bgName} = ${value.toFixed(2)}:1 (mínimo ${min}:1)`)
      }
    }
  }
  check(`tema ${themeName}: ${pairs} pares texto/fondo, borde de campos y foco cumplen WCAG AA`, bad.length === 0, bad.join('; '))
}

// ---- Tema oscuro: ni negro puro, ni gris neutro; fondos distinguibles y bordes visibles
{
  const color = (name) => parseColor(resolve(dark, name))
  const app = color('--color-bg-app')
  const surface = color('--color-surface')
  const raised = color('--color-surface-raised')
  const subtle = color('--color-surface-subtle')
  const tones = { fondo: app, superficie: surface, elevada: raised, tenue: subtle }
  const pure = Object.entries(tones).filter(([, c]) => c.r + c.g + c.b < 30)
  check('oscuro: ningún fondo es negro puro', pure.length === 0, pure.map(([n]) => n).join(', '))
  const notBlue = Object.entries(tones).filter(([, c]) => !(c.b - c.r >= 8))
  check('oscuro: los fondos son azul grafito (no gris neutro)', notBlue.length === 0, notBlue.map(([n]) => n).join(', '))
  const bg = ratio(app, surface)
  check('oscuro: el fondo se distingue de la superficie y ésta de la elevada', bg >= 1.08 && ratio(surface, raised) >= 1.05, `fondo/superficie ${bg.toFixed(2)}, superficie/elevada ${ratio(surface, raised).toFixed(2)}`)
  const border = ratio(color('--color-border'), surface)
  const strong = ratio(color('--color-border-strong'), surface)
  check('oscuro: los bordes se ven sobre la superficie (divisores y bordes de tarjetas)', border >= 1.3 && strong >= 2.0, `divisor ${border.toFixed(2)}:1, borde ${strong.toFixed(2)}:1`)
  const hover = ratio(color('--color-surface-hover'), surface)
  const pressed = ratio(color('--color-surface-pressed'), color('--color-surface-hover'))
  check('oscuro: hover y presionado se distinguen del reposo', hover >= 1.1 && pressed >= 1.05, `hover ${hover.toFixed(2)}, presionado ${pressed.toFixed(2)}`)
  const redOn = ratio(color('--alert-on-red'), color('--alert-red'))
  const yellowOn = ratio(color('--alert-on-yellow'), color('--alert-yellow'))
  check('oscuro: la alerta roja y la amarilla se leen (≥4.5:1)', redOn >= 4.5 && yellowOn >= 4.5, `roja ${redOn.toFixed(2)}, amarilla ${yellowOn.toFixed(2)}`)
}

// ---- Los dos temas definen lo mismo
{
  const colorTokens = Object.keys(light).filter((name) => /^--(color|alert)-/.test(name))
  const missing = colorTokens.filter((name) => resolve(dark, name) === undefined)
  check(`los ${colorTokens.length} tokens de color existen en ambos temas`, missing.length === 0, missing.join(', '))
  const fixedInDark = ['--map-ref-ruta', '--alert-on-red', '--alert-on-yellow']
  check('el tema oscuro solo redefine tokens que existen en el claro', Object.keys(darkOnly).every((name) => name in light), Object.keys(darkOnly).filter((name) => !(name in light)).join(', '))
  void fixedInDark
}

// ---- Movimiento: duraciones dentro de los rangos del sistema
{
  const ms = (name) => parseFloat(light[name])
  check('movimiento: inmediato 80-120 ms, rápido 140-180 ms, normal 200-260 ms, énfasis 300-420 ms', ms('--dur-instant') >= 80 && ms('--dur-instant') <= 120 && ms('--dur-fast') >= 140 && ms('--dur-fast') <= 180 && ms('--dur-normal') >= 200 && ms('--dur-normal') <= 260 && ms('--dur-emphasis') >= 300 && ms('--dur-emphasis') <= 420,
    ['--dur-instant', '--dur-fast', '--dur-normal', '--dur-emphasis'].map((n) => `${n}=${light[n]}`).join(' '))
}

// ---- Los CSS usan tokens que existen y no dejan colores ni duraciones sueltas
const cssFiles = ['styles/tokens.css', 'styles.css', ...readdirSync(new URL('styles/', dir)).filter((f) => f.endsWith('.css') && f !== 'tokens.css').map((f) => `styles/${f}`)]
const defined = new Set(Object.keys(light))
const sources = {}
for (const file of cssFiles) {
  sources[file] = read(file)
  for (const match of sources[file].matchAll(/(--[\w-]+)\s*:/g)) defined.add(match[1])
}
// Propiedades que fija el propio componente en línea (style={{ '--x': ... }}).
const inline = new Set()
for (const file of readdirSync(new URL('components/', dir), { recursive: true })) {
  if (typeof file === 'string' && file.endsWith('.tsx')) for (const match of read(`components/${file}`).matchAll(/'(--[\w-]+)'\s*:/g)) inline.add(match[1])
}
for (const file of readdirSync(new URL('pages/', dir))) if (file.endsWith('.tsx')) for (const match of read(`pages/${file}`).matchAll(/'(--[\w-]+)'\s*:/g)) inline.add(match[1])
const unknown = []
for (const [file, css] of Object.entries(sources)) {
  for (const match of css.matchAll(/var\(\s*(--[\w-]+)\s*(,|\))/g)) {
    if (!defined.has(match[1]) && !inline.has(match[1])) unknown.push(`${file}: ${match[1]}`)
  }
}
check('todo var(--token) que usan los CSS está definido', unknown.length === 0, [...new Set(unknown)].slice(0, 8).join('; '))

const components = sources['styles.css'].replace(/\/\*[\s\S]*?\*\//g, '')
const looseColors = [...components.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g)].map((m) => m[0])
check('los componentes no usan colores sueltos (hex/rgb): todo sale de un token', looseColors.length === 0, looseColors.slice(0, 6).join(' '))

// Valores de la escala escritos a mano: tamaños de letra, huecos y capas salen de los tokens (la escala se cambia en un solo lugar).
{
  const literalFont = [...components.matchAll(/font-size:\s*(11|12|13|14|15|16|18|22|28)px/g)].map((m) => m[0])
  check('los componentes usan la escala tipográfica (--text-*) y no tamaños de letra sueltos', literalFont.length === 0, [...new Set(literalFont)].join(', '))
  const literalGap = [...components.matchAll(/(?:^|[\s;{])gap:\s*(?:4|8|12|16|20)px(?:\s+(?:4|8|12|16|20)px)?\s*;/g)].map((m) => m[0].trim())
  check('los componentes usan la escala de espaciado (--space-*) en los huecos', literalGap.length === 0, [...new Set(literalGap)].join(', '))
  const literalTime = [...components.matchAll(/(?:transition|animation)(?:-duration|-delay)?:[^;{}]*?\b\d*\.?\d+m?s\b/g)].map((m) => m[0].replace(/\s+/g, ' '))
  check('las duraciones de movimiento salen de los tokens (--dur-*, --delay-*), no de segundos sueltos', literalTime.length === 0, literalTime.slice(0, 4).join(' | '))
  const motion = read('styles/motion.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const motionTime = [...motion.matchAll(/(?:transition|animation)(?:-duration|-delay)?:[^;{}]*?\b\d*\.?\d+m?s\b/g)].map((m) => m[0].replace(/\s+/g, ' '))
  // Fuera de los tokens solo quedan los retardos escalonados de la entrada de pantalla (40 y 80 ms), la entrada del ingreso (80 ms),
  // el ciclo de la barra de actividad (1,2 s) y el modo de reducir movimiento (0,01 ms, el retardo de transición en 0 y el giro lento de 1,6 s).
  const allowed = /animation-delay: (?:40|80|0)ms|transition-delay: 0ms|\) 80ms|activity-slide 1\.2s|0\.01ms|1\.6s/
  const strayMotion = motionTime.filter((line) => !allowed.test(line))
  check('motion.css no fija duraciones propias fuera de los tokens (salvo los retardos escalonados y los bucles de carga)', strayMotion.length === 0, strayMotion.slice(0, 4).join(' | '))
  const literalZ = [...components.matchAll(/z-index:\s*(25|100|9000|9010|9800|10000|10010|10020|10030)\s*;/g)].map((m) => m[0])
  check('las capas (z-index) salen de la escala --z-* y no de números sueltos', literalZ.length === 0, [...new Set(literalZ)].join(', '))
}

// Texto sobre el fondo de la alerta: sin opacidad parcial. El blanco sobre el rojo de alerta del tema oscuro da 5,0:1; al 92 % de opacidad
// baja a 4,47:1 y deja de cumplir AA, algo que el contraste entre tokens no ve (lo encontró axe en la línea de estado de la pantalla
// operativa).
{
  const faded = []
  for (const match of components.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1].trim()
    if (!/\.ra-ov-/.test(selector) || /::(?:before|after)/.test(selector)) continue
    const opacity = match[2].match(/(?:^|[;\s])opacity:\s*([\d.]+)/)
    if (opacity && Number(opacity[1]) < 1) faded.push(`${selector.replace(/\s+/g, ' ')} (${opacity[1]})`)
  }
  check('el texto de la pantalla operativa (.ra-ov-*) no usa opacidad parcial (rompe el contraste AA sobre el rojo)', faded.length === 0, faded.join(' | '))
}

// Foco de los campos: el borde enfocado sale del token del anillo de foco (el contraste de ese token con cada superficie ya se exige
// arriba, 3:1 en claro y en oscuro). Con el azul del botón principal el foco quedaba por debajo de 3:1 en el tema oscuro.
{
  const focusBorder = (selector) => {
    const start = components.indexOf(selector + ' {')
    if (start < 0) return null
    return components.slice(start, components.indexOf('}', start)).match(/border-color:\s*([^;]+);/)?.[1].trim() ?? null
  }
  for (const selector of [':where(input, select, textarea):focus', '.search-input:focus-within']) {
    const value = focusBorder(selector)
    check(`el borde enfocado de ${selector} usa --color-focus-ring`, value === 'var(--color-focus-ring)', `usa ${value ?? 'nada (no se encontró la regla)'}`)
  }
}

// Utilidades: cada clase u-* que usa una pantalla tiene su regla, y los estilos en línea no vuelven a crecer.
{
  const utilities = read('styles/utilities.css')
  const defined = new Set([...utilities.matchAll(/\.(u-[\w-]+)\s*\{/g)].map((m) => m[1]))
  const tsx = []
  const walk = (folder) => {
    for (const entry of readdirSync(new URL(folder, dir), { withFileTypes: true })) {
      if (entry.isDirectory()) walk(`${folder}${entry.name}/`)
      else if (entry.name.endsWith('.tsx')) tsx.push(`${folder}${entry.name}`)
    }
  }
  walk('')
  const used = new Map()
  let inlineStyles = 0
  for (const file of tsx) {
    const source = read(file)
    for (const match of source.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
      for (const cls of (match[1] ?? match[2] ?? '').split(/\s+/)) if (/^u-[\w-]+$/.test(cls)) used.set(cls, file)
    }
    inlineStyles += (source.match(/style=\{\{/g) ?? []).length
  }
  const undefinedClasses = [...used].filter(([cls]) => !defined.has(cls)).map(([cls, file]) => `${cls} (${file})`)
  check(`las ${used.size} clases de utilidad en uso tienen su regla en styles/utilities.css`, undefinedClasses.length === 0, undefinedClasses.join(', '))
  const unused = [...defined].filter((cls) => !used.has(cls))
  check('styles/utilities.css no guarda reglas que ninguna pantalla use', unused.length === 0, unused.join(', '))
  // Tope de estilos en línea (antes de v1.23.0 eran 771). Los que quedan son valores dinámicos o propios de un componente; si
  // un cambio necesita más, primero se busca la clase de utilidad o de componente que corresponda.
  const BUDGET = 200
  check(`los estilos en línea no superan el tope (${inlineStyles} de ${BUDGET}; eran 771 antes de v1.23.0)`, inlineStyles <= BUDGET, `hay ${inlineStyles}`)
}

// ---- v1.24.0: acento celeste, movimiento de botones y menú, interruptor «Animaciones»
{
  const lightOk = (name) => resolve(light, name)
  const darkOk = (name) => resolve(dark, name)
  // El celeste marca la ruta activa, el foco y los enlaces: es un indicador (3:1), nunca el color de un texto de alerta.
  for (const [themeName, theme] of [['claro', light], ['oscuro', dark]]) {
    const sky = parseColor(resolve(theme, '--color-sky'))
    const worst = Math.min(...['--color-surface', '--color-bg-app', '--color-sidebar-bg'].map((bg) => ratio(sky, parseColor(resolve(theme, bg)))))
    check('celeste (' + themeName + '): el indicador de ruta activa se distingue de las superficies (≥ 3:1) — ' + worst.toFixed(2), worst >= 3)
  }
  check('oscuro: el anillo de foco y el enlace son celestes y se leen sobre azul noche (≥ 4.5:1 el enlace, ≥ 3:1 el anillo)',
    ratio(parseColor(darkOk('--color-link')), parseColor(darkOk('--color-surface'))) >= 4.5 && ratio(parseColor(darkOk('--color-focus-ring')), parseColor(darkOk('--color-surface'))) >= 3)
  void lightOk
  const ms = (name) => parseFloat(light[name])
  check('botones con mouse: realce de 140 ms, escala máxima 1.035 y elevación de 2 px; al presionar 0.97', ms('--dur-hover') === 140 && parseFloat(light['--motion-hover-scale']) === 1.035 && parseFloat(light['--motion-hover-lift']) === 2 && parseFloat(light['--motion-press']) === 0.97)
  check('menú lateral: abre en 200 ms, espera 90 ms para cerrar y cierra en 160 ms', ms('--dur-menu-open') === 200 && ms('--delay-menu-close') === 90 && ms('--dur-menu-close') === 160)
  check('pantalla del logo: hasta 480 ms', ms('--dur-splash') > 0 && ms('--dur-splash') <= 480)

  const motionCss = read('styles/motion.css').replace(/\r\n/g, '\n')
  // El hover con mouse vive solo dentro de (hover: hover) and (pointer: fine): en una pantalla táctil nada depende de pasar el puntero.
  const hoverBlock = motionCss.slice(motionCss.indexOf('@media (hover: hover) and (pointer: fine) {'))
  check('el realce con mouse (elevación y escala) está dentro de (hover: hover) and (pointer: fine)', /\(hover: hover\) and \(pointer: fine\)/.test(motionCss) && /--motion-hover-scale/.test(hoverBlock.slice(0, hoverBlock.indexOf('\n}\n') + 3)) && !/--motion-hover-scale/.test(motionCss.slice(0, motionCss.indexOf('@media (hover: hover) and (pointer: fine) {'))))
  check('el hover no cambia el tamaño real del botón: solo transform y sombra (ni width, ni height, ni padding, ni margin)', !/:hover[^{]*\{[^}]*(width|height|padding|margin)\s*:/.test(hoverBlock.slice(0, hoverBlock.indexOf('\n}\n') + 3)))

  // «Animaciones» apagadas = «reducir movimiento»: mismas reglas, mismos valores.
  const norm = (text) => text.replace(/:root\[data-motion='off'\]\s*\{/g, ':root {').replace(/:root\[data-motion='off'\]\s*/g, '').replace(/\s+/g, ' ').replace(/\s*([{}:;,])\s*/g, '$1').trim()
  const reduceStart = motionCss.indexOf('@media (prefers-reduced-motion: reduce) {')
  const reduceEnd = motionCss.indexOf('\n}\n', reduceStart) + 3
  const reduceRules = norm(motionCss.slice(reduceStart + '@media (prefers-reduced-motion: reduce) {'.length, reduceEnd - 2))
  const offStart = motionCss.indexOf("/* Interruptor «Animaciones» apagado")
  const offEnd = motionCss.indexOf('/* Pantalla del logo')
  const offRules = norm(motionCss.slice(motionCss.indexOf("\n", motionCss.indexOf('*/', offStart)), offEnd))
  check('«Animaciones» apagadas aplica exactamente las mismas reglas que «reducir movimiento» del sistema', reduceStart > 0 && offStart > 0 && reduceRules.length > 200 && reduceRules.replace(/^:root\{/, ':root{') === offRules.replace(/^:root\{/, ':root{'), 'reduce=' + reduceRules.length + ' off=' + offRules.length)
  // Los tiempos nuevos también se anulan en ambos bloques.
  for (const token of ['--dur-hover', '--dur-menu-open', '--dur-menu-close', '--dur-splash', '--motion-hover-scale', '--motion-hover-lift']) {
    check('sin animaciones, ' + token + ' vale cero o neutro (en los dos bloques)', (motionCss.match(new RegExp(token + ':\\s*(0\\.01ms|1|0px)', 'g')) ?? []).length === 2)
  }
  const themeInit = readFileSync(new URL('../../../frontend/public/theme-init.js', import.meta.url), 'utf8')
  check('el interruptor «Animaciones» se aplica antes del primer dibujo (theme-init.js pone data-motion="off")', /siger4-motion/.test(themeInit) && /data-motion/.test(themeInit))
  const sidebar = read('components/layout/Sidebar.tsx')
  check('menú lateral: el hover abre solo con mouse (no con un toque) y en pantallas táctiles se abre con un botón', /pointerType !== 'mouse'/.test(sidebar) && /sidebar-rail-toggle/.test(sidebar) && /Escape/.test(sidebar) && /focus-visible/.test(sidebar))
  check('menú lateral: cada opción lleva su nombre accesible aunque el texto no se vea', /aria-label=\{count > 0/.test(sidebar) && /title=\{label\}/.test(sidebar))
  const nav = read('styles/navigation.css')
  check('menú lateral: se expande sobre el contenido sin desplazarlo (el panel principal tiene un margen fijo igual a la columna)', /\.app-main-column \{\s*margin-left: var\(--sidebar-rail\)/.test(nav) && /\.app-sidebar\.is-expanded \{\s*width: var\(--sidebar-width\)/.test(nav))
  check('barra inferior del celular: dentro de la columna (no flota), con área segura y sin tapar botones flotantes', /\.bottom-nav \{[^}]*env\(safe-area-inset-bottom\)/.test(nav) && !/\.bottom-nav \{[^}]*position:\s*fixed/.test(nav) && /\.fab,\s*\.fab-menu \{\s*bottom: calc\(var\(--bottom-nav-height\)/.test(nav))

  // Vidrio: solo con soporte, sin "reducir transparencia" y solo en el menú expandido y los diálogos; el resto es sólido.
  const glassStart = nav.indexOf('@supports (backdrop-filter')
  const glassBlock = glassStart >= 0 ? nav.slice(glassStart) : ''
  check('el vidrio existe solo dentro de @supports (backdrop-filter y color-mix) y respeta «reducir transparencia»', glassStart > 0 && /color-mix/.test(glassBlock.slice(0, 160)) && /prefers-reduced-transparency: no-preference/.test(glassBlock))
  check('fuera de ese bloque ninguna regla usa backdrop-filter (el respaldo siempre es sólido)', !/backdrop-filter/.test(nav.slice(0, glassStart)))
  const glassSelectors = [...glassBlock.matchAll(/([.\w:-][^{}]*)\{/g)].map((m) => m[1].trim()).filter((s) => s.startsWith('.'))
  check('el vidrio solo se aplica al menú expandido y a los diálogos', glassSelectors.length === 3 && glassSelectors.every((s) => /^\.(app-sidebar\.is-expanded|modal-overlay|modal)$/.test(s)), glassSelectors.join(' | '))
  check('los tokens del vidrio se calculan con color-mix de los colores del tema (sin colores sueltos)', /--glass-surface: color-mix\(in srgb, var\(--color-surface\)/.test(readFileSync(new URL('../../../frontend/src/styles/tokens.css', import.meta.url), 'utf8')))
}

console.log(results.join('\n'))
const failed = results.filter((line) => line.startsWith('FAIL')).length
console.log(`\n${results.length - failed} PASS, ${failed} FAIL`)
process.exit(failed ? 1 : 0)
