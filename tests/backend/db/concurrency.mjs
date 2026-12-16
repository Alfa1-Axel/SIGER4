// Pruebas de concurrencia de Alertas Regionales (0123 a 0129). Las corre `npm run test:db` al final, y a mano:
//   node tests/backend/db/concurrency.mjs [base_armada]      (por defecto siger4_test, armada antes con run.mjs)
//
// Las suites test_*.sql corren en una sola sesión y se deshacen: no pueden probar dos personas a la vez. Acá cada persona es
// una sesión psql distinta y todas arrancan juntas: quedan esperando un candado consultivo (advisory lock) que una sesión
// "largada" suelta cuando todas ya están en la cola. Los datos se confirman (commit) en una COPIA de la base
// (<base>_conc), que se borra al terminar: la base original no se toca.
//
// Qué prueba: dos receptores del mismo cuartel confirmando a la vez; dos despachadores repitiendo avisos a la vez (sin
// duplicados); dos despachadores reclamando avisos a la vez (cada aviso lo toma uno solo); cerrar la convocatoria mientras se
// envía; confirmar mientras el despachador repite; dos personas finalizando la misma convocatoria; dos personas creando
// convocatorias a la vez (identificadores distintos).
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const PSQL = process.env.PSQL || 'psql'
const PORT = process.env.PGPORT || '54329'
const USER = process.env.PGUSER || 'postgres'
const HOST = process.env.PGHOST || 'localhost'
const SOURCE = process.argv[2] || 'siger4_test'
const COPY = `${SOURCE}_conc`
const GATE = '9876543210123'

if (!['localhost', '127.0.0.1', '::1'].includes(HOST) && !HOST.startsWith('/')) {
  console.error(`PGHOST apunta a otro equipo (${HOST}). Estas pruebas solo corren contra un PostgreSQL local.`)
  process.exit(1)
}
if (!/^[a-z_][a-z0-9_]{0,50}$/.test(SOURCE) || ['postgres', 'template0', 'template1'].includes(SOURCE)) {
  console.error(`Nombre de base no válido: ${SOURCE}`)
  process.exit(1)
}

const ENV = { ...process.env, PGOPTIONS: '-c lc_messages=C -c client_min_messages=warning', PGCLIENTENCODING: 'UTF8' }
const BASE_ARGS = ['-X', '-h', HOST, '-p', PORT, '-U', USER]

function psqlSync(args, db) {
  const run = spawnSync(PSQL, [...BASE_ARGS, '-d', db, ...args], { cwd: HERE, env: ENV, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (run.error) throw new Error(`No se pudo ejecutar psql (${PSQL}): ${run.error.message}`)
  return { code: run.status, out: run.stdout ?? '', err: run.stderr ?? '' }
}
const sql = (text, db = COPY) => {
  const r = psqlSync(['-At', '-v', 'ON_ERROR_STOP=1', '-c', text], db)
  if (r.code !== 0) throw new Error(`SQL falló: ${text}\n${r.err}`)
  return r.out.trim()
}

let passed = 0
let failed = 0
function check(label, ok, detail = '') {
  if (ok) {
    passed += 1
    console.log(`PASS  ${label}`)
  } else {
    failed += 1
    console.log(`FAIL  ${label}${detail ? `  -> ${detail}` : ''}`)
  }
}

// Una sesión que opera como esa persona (o como el despachador) y ejecuta sus sentencias después de la largada.
function identity(who, users) {
  if (who === 'service') {
    return `select set_config('request.jwt.claims', '{"role":"service_role"}', false), set_config('request.jwt.claim.sub', '', false), set_config('request.jwt.claim.role', 'service_role', false);
set session authorization authenticator;
set role service_role;`
  }
  const id = users[who]
  if (!id) throw new Error(`Persona desconocida: ${who}`)
  return `select set_config('request.jwt.claims', '{"sub":"${id}","role":"authenticated"}', false), set_config('request.jwt.claim.sub', '${id}', false), set_config('request.jwt.claim.role', 'authenticated', false);
set session authorization authenticator;
set role authenticated;`
}

function runWorker(db, who, statements, users) {
  const script = [
    '\\set VERBOSITY verbose',
    identity(who, users),
    `select pg_advisory_lock_shared(${GATE});`,
    ...statements.map((s) => `select 'RES|' || (${s})::text;`),
    '\\q',
  ].join('\n')
  return new Promise((resolve) => {
    const child = spawn(PSQL, [...BASE_ARGS, '-d', db, '-At', '-q', '-f', '-'], { env: ENV })
    let out = ''
    let err = ''
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { err += d })
    child.on('close', (code) => {
      const results = out.split(/\r?\n/).filter((l) => l.startsWith('RES|')).map((l) => l.slice(4))
      const errors = [...err.matchAll(/ERROR:\s+(\w{5}):\s*(.*)/g)].map((m) => ({ code: m[1], message: m[2] }))
      resolve({ who, code, results, errors, raw: err })
    })
    child.stdin.write(script + '\n')
    child.stdin.end()
  })
}

// Larga todas juntas: la sesión "largada" toma el candado exclusivo, se espera a que todas estén en la cola y se suelta.
async function race(db, workers, users) {
  const gate = spawn(PSQL, [...BASE_ARGS, '-d', db, '-At', '-q', '-f', '-'], { env: ENV })
  let gateOut = ''
  gate.stdout.on('data', (d) => { gateOut += d })
  const gateClosed = new Promise((r) => gate.on('close', r))
  gate.stdin.write(`select pg_advisory_lock(${GATE});\n\\echo GATE_CLOSED\n`)
  const t0 = Date.now()
  while (!gateOut.includes('GATE_CLOSED')) {
    if (Date.now() - t0 > 15000) throw new Error('La sesión de largada no tomó el candado')
    await new Promise((r) => setTimeout(r, 25))
  }
  const running = workers.map((w) => runWorker(db, w.who, w.sql, users))
  const t1 = Date.now()
  for (;;) {
    const waiting = Number(sql("select count(*) from pg_locks where locktype = 'advisory' and not granted", db))
    if (waiting >= workers.length) break
    if (Date.now() - t1 > 20000) throw new Error(`Solo ${waiting} de ${workers.length} sesiones quedaron esperando la largada`)
    await new Promise((r) => setTimeout(r, 25))
  }
  gate.stdin.write(`select pg_advisory_unlock(${GATE});\n\\q\n`)
  const results = await Promise.all(running)
  await gateClosed
  return results
}

const clean = (rs) => rs.every((r) => r.code === 0 && r.errors.length === 0)
const detail = (rs) => rs.map((r) => `${r.who}: ${r.errors.map((e) => `${e.code} ${e.message}`).join('; ') || r.raw.trim().slice(0, 200) || 'sin errores'}`).join(' | ')
const bad = (rs) => rs.flatMap((r) => r.errors).filter((e) => ['40P01', '40001', '23505', '55P03'].includes(e.code))

// ------------------------------------------------------------------ Preparación
let exitCode = 0
try {
  psqlSync(['-q', '-c', `drop database if exists ${COPY} with (force);`], 'postgres')
  const copy = psqlSync(['-q', '-c', `create database ${COPY} template ${SOURCE};`], 'postgres')
  if (copy.code !== 0) throw new Error(`No se pudo copiar la base ${SOURCE} (¿tiene sesiones abiertas?):\n${copy.err}`)

  const setup = psqlSync(['-v', 'ON_ERROR_STOP=1', '-q', '-f', 'concurrency_setup.sql'], COPY)
  if (setup.code !== 0) throw new Error(`concurrency_setup.sql falló:\n${setup.err}`)
  const ids = {}
  const users = {}
  const profiles = {}
  for (const line of setup.out.split(/\r?\n/)) {
    const p = line.split('|')
    if (p[0] === 'ID') ids[p[1]] = { alert: p[2], station: p[3] }
    if (p[0] === 'USER') users[p[1]] = p[2]
    if (p[0] === 'PROF') profiles[p[1]] = p[2]
  }
  console.log(`Base ${COPY} lista (${Object.keys(ids).length} convocatorias, ${Object.keys(users).length} personas).`)
  const relevant = "('emision', 'repeticion', 'escalada', 'sin_respuesta', 'receptor_agregado')"

  // -------------------------------------------------------------- A. Dos receptores confirman a la vez
  {
    const names = Object.keys(ids).filter((n) => n.startsWith('ack'))
    const workers = names.flatMap((n) => [
      { who: 'comun', sql: [`regional_alert_acknowledge('${ids[n].station}')`] },
      { who: 'cargaS1', sql: [`regional_alert_acknowledge('${ids[n].station}')`] },
    ])
    const rs = await race(COPY, workers, users)
    check('A. confirmar a la vez: ninguna sesión falla ni se traba', clean(rs), detail(rs))
    check('A. no hay bloqueos mutuos ni choques de unicidad', bad(rs).length === 0, JSON.stringify(bad(rs)))
    for (const n of names) {
      const mine = rs.filter((r, i) => workers[i].sql[0].includes(ids[n].station))
      const parsed = mine.map((r) => JSON.parse(r.results[0] ?? 'null'))
      const first = parsed.filter((p) => p && p.already === false).length
      const second = parsed.filter((p) => p && p.already === true).length
      check(`A. ${n}: una sola confirma y la otra recibe "ya confirmado"`, first === 1 && second === 1, JSON.stringify(parsed))
      const row = sql(`select state || '|' || (select count(*) from regional_alert_confirmations c where c.alert_station_id = s.id) || '|' || (select count(*) from regional_alert_events e where e.alert_station_id = s.id and e.event_type = 'amarilla_recibida') || '|' || coalesce(responsible_name, '') || '|' || (select count(*) from regional_alert_push_attempts a where a.alert_station_id = s.id and a.status = 'pendiente' and a.kind in ${relevant}) from regional_alert_stations s where id = '${ids[n].station}'`)
      const [state, confirmations, events, responsible, pendingNotices] = row.split('|')
      check(`A. ${n}: queda "preparando", con una confirmación, un evento y un responsable`, state === 'preparando' && confirmations === '1' && events === '1' && ['comun', 'cargaS1'].includes(responsible), row)
      check(`A. ${n}: no quedan avisos de emisión o repetición pendientes`, pendingNotices === '0', row)
    }
  }

  // -------------------------------------------------------------- B. Dos despachadores repiten a la vez
  {
    const before = sql(`select string_agg(notice_round::text, ',' order by alert_id) from regional_alert_stations where alert_id in ('${ids.tick1.alert}', '${ids.tick2.alert}')`)
    // Dos convocatorias están vencidas: la 1 con dos receptores y la 2 con uno.
    sql(`update regional_alert_stations set next_notice_at = now() - interval '5 seconds', level_since = now() - interval '2 minutes' where alert_id in ('${ids.tick1.alert}', '${ids.tick2.alert}')`)
    const rs = await race(COPY, [1, 2, 3].map(() => ({ who: 'service', sql: ['regional_alerts_tick()'] })), users)
    check('B. tres despachadores a la vez: ninguno falla ni se traba', clean(rs), detail(rs))
    check('B. sin bloqueos mutuos ni choques de unicidad', bad(rs).length === 0, JSON.stringify(bad(rs)))
    const repeated = rs.reduce((n, r) => n + (JSON.parse(r.results[0] ?? '{}').repeated ?? 0), 0)
    check('B. cada cuartel vencido se repite una sola vez en total', repeated === 2, `repeticiones=${repeated}`)
    const after = sql(`select string_agg(notice_round::text, ',' order by alert_id) from regional_alert_stations where alert_id in ('${ids.tick1.alert}', '${ids.tick2.alert}')`)
    const delta = before.split(',').map((v, i) => Number(after.split(',')[i]) - Number(v))
    check('B. la ronda de cada cuartel sube exactamente una', delta.every((d) => d === 1), `${before} -> ${after}`)
    check('B. un aviso de repetición por receptor (2 y 1), sin duplicados', sql(`select count(*) from regional_alert_push_attempts where kind = 'repeticion' and alert_id = '${ids.tick1.alert}'`) === '2'
      && sql(`select count(*) from regional_alert_push_attempts where kind = 'repeticion' and alert_id = '${ids.tick2.alert}'`) === '1')
    check('B. ningún (cuartel, persona, tipo, ronda) está repetido', sql("select count(*) from (select 1 from regional_alert_push_attempts where kind in ('emision', 'repeticion', 'escalada', 'sin_respuesta') group by alert_station_id, profile_id, kind, notice_round having count(*) > 1) x") === '0')
    const again = psqlSync(['-At', '-c', `select set_config('request.jwt.claims', '{"role":"service_role"}', false); set role service_role; select regional_alerts_tick()::text`], COPY)
    check('B. una corrida más enseguida no repite nada (idempotente)', again.out.includes('"repeated": 0') || again.out.includes('"repeated":0'), again.out + again.err)
  }

  // -------------------------------------------------------------- C. Dos despachadores reclaman a la vez
  {
    const pending = Number(sql("select count(*) from regional_alert_push_attempts where status = 'pendiente'"))
    const rs = await race(COPY, [1, 2, 3].map(() => ({ who: 'service', sql: ['regional_alert_claim_attempts(50)'] })), users)
    check('C. tres despachadores reclamando a la vez: ninguno falla ni se traba', clean(rs), detail(rs))
    check('C. sin bloqueos mutuos ni choques de unicidad', bad(rs).length === 0, JSON.stringify(bad(rs)))
    const lists = rs.map((r) => JSON.parse(r.results[0] ?? '[]'))
    const all = lists.flat().map((a) => a.attempt_id)
    check('C. ningún aviso lo toma más de un despachador', new Set(all).size === all.length, `reclamados=${all.length}, distintos=${new Set(all).size}`)
    check('C. se reclamó algo (había avisos pendientes)', pending > 0 && all.length > 0, `pendientes antes=${pending}`)
    check('C. todo lo reclamado quedó "enviando" con un intento, y no queda nada pendiente', sql(`select count(*) from regional_alert_push_attempts where status = 'enviando' and tries = 1`) === String(all.length)
      && sql("select count(*) from regional_alert_push_attempts where status = 'pendiente'") === '0')
    check('C. ningún aviso mezcla convocatorias', lists.flat().every((a) => sql(`select count(*) from regional_alert_push_attempts where id = '${a.attempt_id}' and alert_id = '${a.alert_id}'`) === '1'))
  }

  // -------------------------------------------------------------- D. Cerrar mientras se envía
  {
    sql(`update regional_alert_stations set next_notice_at = now() - interval '5 seconds', level_since = now() - interval '2 minutes' where alert_id = '${ids.lift.alert}'`)
    psqlSync(['-At', '-c', `select set_config('request.jwt.claims', '{"role":"service_role"}', false); set role service_role; select regional_alerts_tick()::text`], COPY)
    const queued = sql(`select count(*) from regional_alert_push_attempts where alert_id = '${ids.lift.alert}' and kind = 'repeticion' and status = 'pendiente'`)
    check('D. hay repeticiones pendientes antes de cerrar', queued === '2', `pendientes=${queued}`)
    const rs = await race(COPY, [
      { who: 'service', sql: ['regional_alert_claim_attempts(50)'] },
      { who: 'coord', sql: [`regional_alert_lift('${ids.lift.alert}', 'amarillas', null, 'Prueba de concurrencia')`] },
      { who: 'service', sql: ['regional_alert_claim_attempts(50)'] },
    ], users)
    check('D. levantar mientras se reclaman avisos: nadie falla ni se traba', clean(rs), detail(rs))
    check('D. sin bloqueos mutuos ni choques de unicidad', bad(rs).length === 0, JSON.stringify(bad(rs)))
    const lifted = rs.find((r) => r.who === 'coord')
    check('D. el levantamiento se aplica', JSON.parse(lifted.results[0] ?? '{}').ok === true, lifted.results[0])
    check('D. el cuartel queda levantado', sql(`select state from regional_alert_stations where id = '${ids.lift.station}'`) === 'levantada')
    const next = psqlSync(['-At', '-c', `select set_config('request.jwt.claims', '{"role":"service_role"}', false); set role service_role; select regional_alert_claim_attempts(50)::text`], COPY)
    const after = JSON.parse(next.out.trim().split(/\r?\n/).pop() || '[]').filter((a) => a.alert_id === ids.lift.alert && ['emision', 'repeticion', 'escalada', 'sin_respuesta'].includes(a.kind))
    check('D. después de levantar, no se reclama ninguna emisión ni repetición de esa convocatoria', after.length === 0, JSON.stringify(after.map((a) => a.kind)))
    check('D. no queda ninguna emisión o repetición pendiente de esa convocatoria', sql(`select count(*) from regional_alert_push_attempts where alert_id = '${ids.lift.alert}' and status = 'pendiente' and kind in ('emision', 'repeticion', 'escalada', 'sin_respuesta')`) === '0')
  }

  // -------------------------------------------------------------- E. Confirmar mientras el despachador repite
  {
    sql(`update regional_alert_stations set next_notice_at = now() - interval '5 seconds', level_since = now() - interval '2 minutes' where alert_id = '${ids.mix.alert}'`)
    const rs = await race(COPY, [
      { who: 'service', sql: ['regional_alerts_tick()'] },
      { who: 'comun', sql: [`regional_alert_acknowledge('${ids.mix.station}')`] },
      { who: 'cargaS1', sql: [`regional_alert_acknowledge('${ids.mix.station}')`] },
      { who: 'service', sql: ['regional_alerts_tick()'] },
    ], users)
    check('E. confirmar mientras el despachador repite: nadie falla ni se traba', clean(rs), detail(rs))
    check('E. sin bloqueos mutuos ni choques de unicidad', bad(rs).length === 0, JSON.stringify(bad(rs)))
    check('E. el cuartel queda "preparando" con una sola confirmación', sql(`select state || '|' || (select count(*) from regional_alert_confirmations where alert_station_id = '${ids.mix.station}') from regional_alert_stations where id = '${ids.mix.station}'`) === 'preparando|1')
    check('E. no queda un aviso de repetición pendiente después de confirmar', sql(`select count(*) from regional_alert_push_attempts where alert_station_id = '${ids.mix.station}' and status = 'pendiente' and kind in ${relevant}`) === '0')
  }

  // -------------------------------------------------------------- F. Dos personas finalizan la misma convocatoria
  {
    const rs = await race(COPY, [
      { who: 'coord', sql: [`regional_alert_finalize('${ids.fin.alert}', 'Prueba de concurrencia')`] },
      { who: 'admin', sql: [`regional_alert_finalize('${ids.fin.alert}', 'Prueba de concurrencia')`] },
    ], users)
    check('F. sin bloqueos mutuos ni choques de unicidad', bad(rs).length === 0, JSON.stringify(bad(rs)))
    const oks = rs.filter((r) => r.code === 0 && r.errors.length === 0 && JSON.parse(r.results[0] ?? '{}').ok === true).length
    const refused = rs.filter((r) => r.errors.length > 0 && r.errors.every((e) => e.code === 'P0001')).length
    check('F. una finaliza y la otra recibe un aviso de negocio (o ambas devuelven ok sin duplicar)', oks >= 1 && oks + refused === 2, detail(rs))
    check('F. la convocatoria queda cerrada y con un solo evento de cierre', ['finalizada', 'archivada'].includes(sql(`select status from regional_alerts where id = '${ids.fin.alert}'`))
      && sql(`select count(*) from regional_alert_events where alert_id = '${ids.fin.alert}' and event_type = 'convocatoria_finalizada'`) === '1')
  }

  // -------------------------------------------------------------- G. Dos personas crean convocatorias a la vez
  {
    const payload = JSON.stringify({
      kind: 'real', description: 'Creación simultánea', requesting_station_name: 'Cuartel Solicitante', reference_point: 'Ruta 5',
      general_instructions: 'Presentarse', collaboration_needed: 'Dotaciones',
      stations: [{ station_id: 'aaaa0000-0000-4000-8000-000000000001', level: 'amarilla', receivers: [profiles.comun, profiles.cargaS1] }],
    }).replace(/'/g, "''")
    const call = `regional_alert_create('${payload}'::jsonb, true)`
    const workers = ['coord', 'admin', 'coord', 'admin', 'coord', 'admin'].map((who) => ({ who, sql: [call] }))
    const rs = await race(COPY, workers, users)
    check('G. seis creaciones a la vez: ninguna falla ni se traba', clean(rs), detail(rs))
    check('G. sin bloqueos mutuos ni choques de unicidad', bad(rs).length === 0, JSON.stringify(bad(rs)))
    const codes = rs.map((r) => JSON.parse(r.results[0] ?? '{}').code).filter(Boolean)
    check('G. cada convocatoria recibe un identificador distinto', codes.length === 6 && new Set(codes).size === 6, codes.join(', '))
    const nums = codes.map((c) => Number(c.split('-').pop())).sort((a, b) => a - b)
    check('G. los identificadores son correlativos, sin saltos', nums.every((n, i) => i === 0 || n === nums[i - 1] + 1), nums.join(','))
  }
} catch (e) {
  console.error(`\n✖ ${e.message}`)
  exitCode = 1
} finally {
  psqlSync(['-q', '-c', `drop database if exists ${COPY} with (force);`], 'postgres')
}

console.log(`\nConcurrencia: ${passed} PASS, ${failed} FAIL.`)
process.exit(exitCode || (failed || !passed ? 1 : 0))
