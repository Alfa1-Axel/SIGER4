// Backend simulado de Alertas Regionales (migraciones 0123 a 0129).
// Es SOLO evidencia de pantalla: reproduce a mano lo que devuelven las funciones de la base para que la interfaz tenga con qué
// hablar (quién ve qué, estados de cada cuartel, ficha, informe). La seguridad real y las reglas de negocio se prueban contra una
// base de datos de verdad (tests/backend/db/test_0124_regional_alerts.sql y concurrency.mjs).
import { PROF, ST } from './fixtures.mjs'

const iso = (minutes = 0) => new Date(Date.now() + minutes * 60000).toISOString()

export const AL = {
  real: 'a8000000-0000-4000-8000-000000000001',
  simulacro: 'a8000000-0000-4000-8000-000000000002',
  cerrada: 'a8000000-0000-4000-8000-000000000003',
  // cuarteles convocados de la convocatoria real
  sPend: 'a8100000-0000-4000-8000-000000000001', // amarilla sin confirmar (la persona receptora)
  sPrep: 'a8100000-0000-4000-8000-000000000002', // amarilla preparando recursos
  sNoResp: 'a8100000-0000-4000-8000-000000000003', // sin respuesta
  sMov: 'a8100000-0000-4000-8000-000000000004', // roja desplazándose
  sSheet: 'a8100000-0000-4000-8000-000000000005', // amarilla con ficha enviada
  sRed: 'a8100000-0000-4000-8000-000000000006', // roja directa sin confirmar (persona receptora roja)
  // simulacro
  dPend: 'a8200000-0000-4000-8000-000000000001',
  // cerrada
  cDone: 'a8300000-0000-4000-8000-000000000001',
}

const NAMES = ['Cuartel Central', 'Cuartel Norte', 'Cuartel Sur', 'Cuartel Este', 'Cuartel Oeste']

function receiver(over = {}) {
  return { id: crypto.randomUUID(), profile_id: PROF.exm, name: 'María Gómez', outside_station: false, first_seen_at: null, phone: '3573421001', is_me: false, ...over }
}

function station(over = {}) {
  return {
    id: AL.sPend,
    alert_id: AL.real,
    station_id: ST[0],
    station_name: NAMES[0],
    level: 'amarilla',
    state: 'pendiente',
    direct_red: false,
    yellow_at: iso(-3),
    red_at: null,
    level_since: iso(-3),
    responsible_profile_id: null,
    responsible_name: null,
    responsible_at: null,
    red_instructions: null,
    red_reference_point: null,
    red_location_url: null,
    red_latitude: null,
    red_longitude: null,
    notice_round: 2,
    no_response_at: null,
    pending_contact_since: null,
    deployed_at: null,
    returned_at: null,
    returned_by_name: null,
    return_note: null,
    lifted_at: null,
    lifted_level: null,
    lifted_reason: null,
    sheet_status: 'sin_ficha',
    sheet_version: 0,
    sheet_submitted_at: null,
    sheet_submitted_by_name: null,
    version: 1,
    station_phone: '03573 421000',
    station_whatsapp: '3573421000',
    receivers: [receiver({ is_me: false })],
    units: [],
    totals: { units: 0, personnel: 0, water_liters: 0, equipment: '' },
    confirmations: [],
    contacts: [],
    ...over,
  }
}

const unit = (label, personnel, liters, equipment, responsible) => ({
  id: crypto.randomUUID(),
  vehicle_id: crypto.randomUUID(),
  vehicle_label: label,
  vehicle_type: 'Autobomba',
  water_capacity_liters: liters,
  personnel_count: personnel,
  equipment,
  responsible_name: responsible,
})

function buildState() {
  const real = {
    id: AL.real,
    code: 'AR-2026-0007',
    kind: 'real',
    status: 'movilizacion_parcial',
    region_id: '11111111-1111-4111-8111-111111111111',
    requesting_station_id: ST[1],
    requesting_station_name: NAMES[1],
    description: 'Incendio forestal con frente activo hacia el sur, se necesitan autobombas y personal con equipo de monte.',
    collaboration_needed: 'Tres autobombas con 3000 litros o más, brigada de monte.',
    reference_point: 'Camino rural km 14, frente al acceso de la cantera',
    latitude: -31.62,
    longitude: -63.41,
    location_url: 'https://maps.google.com/?q=-31.62,-63.41',
    general_instructions: 'Presentarse en el puesto de comando con equipo completo y radio. Reportar por canal 3.',
    created_by_name: 'Laura Fernández',
    created_at: iso(-42),
    issued_at: iso(-40),
    finalized_at: null,
    finalize_reason: null,
    archived_at: null,
    version: 3,
  }
  const drill = {
    ...real,
    id: AL.simulacro,
    code: 'SM-2026-0002',
    kind: 'simulacro',
    status: 'activa',
    description: 'Simulacro de convocatoria regional.',
    created_at: iso(-10),
    issued_at: iso(-9),
    version: 1,
  }
  const closed = {
    ...real,
    id: AL.cerrada,
    code: 'AR-2026-0005',
    status: 'finalizada',
    description: 'Incendio de pastizal controlado.',
    created_at: iso(-60 * 30),
    issued_at: iso(-60 * 30 + 2),
    finalized_at: iso(-60 * 26),
    finalize_reason: 'Incendio controlado.',
    version: 9,
  }
  const stations = [
    station({ id: AL.sPend, station_id: ST[0], station_name: NAMES[0] }),
    station({
      id: AL.sPrep,
      station_id: ST[1],
      station_name: NAMES[1],
      state: 'preparando',
      responsible_profile_id: PROF.integ,
      responsible_name: 'Jorge Pereyra',
      responsible_at: iso(-2),
      sheet_status: 'borrador',
      sheet_version: 2,
      units: [unit('Autobomba 3 · AB-103', 4, 3000, 'Mangueras 45 mm, motobomba', 'Jorge Pereyra')],
      totals: { units: 1, personnel: 4, water_liters: 3000, equipment: 'Mangueras 45 mm, motobomba' },
      confirmations: [{ level: 'amarilla', profile_name: 'Jorge Pereyra', confirmed_at: iso(-2) }],
    }),
    station({
      id: AL.sNoResp,
      station_id: ST[2],
      station_name: NAMES[2],
      state: 'sin_respuesta',
      no_response_at: iso(-4),
      pending_contact_since: iso(-4),
      yellow_at: iso(-12),
      level_since: iso(-12),
      notice_round: 11,
    }),
    station({
      id: AL.sMov,
      station_id: ST[3],
      station_name: NAMES[3],
      level: 'roja',
      state: 'desplazandose',
      red_at: iso(-15),
      level_since: iso(-15),
      deployed_at: iso(-9),
      responsible_profile_id: PROF.jefe,
      responsible_name: 'Ricardo Molina',
      responsible_at: iso(-30),
      sheet_status: 'enviada',
      sheet_version: 4,
      sheet_submitted_at: iso(-20),
      sheet_submitted_by_name: 'Ricardo Molina',
      units: [unit('Autobomba 1 · AB-101', 5, 4000, 'Equipo de monte, radio', 'Ricardo Molina'), unit('Camioneta 2 · CT-202', 3, 600, 'Motosierra', 'Ana Ruiz')],
      totals: { units: 2, personnel: 8, water_liters: 4600, equipment: 'Equipo de monte, radio, motosierra' },
      confirmations: [
        { level: 'amarilla', profile_name: 'Ricardo Molina', confirmed_at: iso(-30) },
        { level: 'roja', profile_name: 'Ricardo Molina', confirmed_at: iso(-14) },
      ],
      red_instructions: 'Ir directo al frente sur, sin pasar por el puesto de comando.',
    }),
    station({
      id: AL.sSheet,
      station_id: ST[4],
      station_name: NAMES[4],
      state: 'ficha_enviada',
      responsible_profile_id: PROF.secre,
      responsible_name: 'Sofía Díaz',
      responsible_at: iso(-25),
      sheet_status: 'enviada',
      sheet_version: 3,
      sheet_submitted_at: iso(-18),
      sheet_submitted_by_name: 'Sofía Díaz',
      units: [unit('Autobomba 2 · AB-202', 4, 2500, 'Mangueras', 'Sofía Díaz')],
      totals: { units: 1, personnel: 4, water_liters: 2500, equipment: 'Mangueras' },
      confirmations: [{ level: 'amarilla', profile_name: 'Sofía Díaz', confirmed_at: iso(-25) }],
    }),
  ]
  const redDirect = station({
    id: AL.sRed,
    alert_id: AL.real,
    station_id: ST[0],
    station_name: NAMES[0],
    level: 'roja',
    state: 'pendiente',
    direct_red: true,
    red_at: iso(-1),
    yellow_at: null,
    level_since: iso(-1),
    red_instructions: 'Salida inmediata. Reunirse con Cuartel Sur en el cruce de rutas.',
  })
  const drillStation = station({ id: AL.dPend, alert_id: AL.simulacro, station_id: ST[0], station_name: NAMES[0], level_since: iso(-9), yellow_at: iso(-9) })
  const doneStation = station({
    id: AL.cDone,
    alert_id: AL.cerrada,
    station_id: ST[1],
    station_name: NAMES[1],
    state: 'retorno',
    level: 'roja',
    red_at: iso(-60 * 29),
    yellow_at: iso(-60 * 30),
    deployed_at: iso(-60 * 28),
    returned_at: iso(-60 * 26),
    returned_by_name: 'Jorge Pereyra',
    responsible_name: 'Jorge Pereyra',
    sheet_status: 'enviada',
    units: [unit('Autobomba 3 · AB-103', 4, 3000, 'Mangueras', 'Jorge Pereyra')],
    totals: { units: 1, personnel: 4, water_liters: 3000, equipment: 'Mangueras' },
  })
  return { real, drill, closed, stations, redDirect, drillStation, doneStation }
}

const counts = (sts) => ({
  amarilla: sts.filter((s) => s.level === 'amarilla' && !s.lifted_at && s.state !== 'retorno').length,
  roja: sts.filter((s) => s.level === 'roja' && !s.lifted_at && s.state !== 'retorno').length,
  pendientes: sts.filter((s) => s.state === 'pendiente').length,
  sin_respuesta: sts.filter((s) => s.state === 'sin_respuesta').length,
  desplazandose: sts.filter((s) => s.state === 'desplazandose').length,
  retornaron: sts.filter((s) => s.state === 'retorno').length,
  levantadas: sts.filter((s) => s.lifted_at).length,
  total: sts.length,
  contactos_pendientes: sts.filter((s) => s.pending_contact_since).length,
})

export function createMock80({ tables, opts }) {
  const S = buildState()
  const calls = []
  const inflight = []
  const who = () => opts.who ?? 'admin'
  const roles = () => tables.user_roles.filter((r) => r.profile_id === PROF[who()]).map((r) => r.role)
  // opts.alerts fuerza el perfil (receptor, receptor_roja, delegado, ninguno); sin él se deduce de los roles.
  const profile = () => {
    if (opts.alerts) return opts.alerts
    const r = roles()
    if (r.includes('informatica_r4')) return 'informatica'
    if (r.includes('coordinador_regional')) return 'coordinador'
    return 'ninguno'
  }
  const access = () => {
    const p = profile()
    const base = { has_access: false, can_control: false, is_authority: false, is_informatica: false, is_coordinator: false, is_delegate: false, is_receiver: false, has_report_access: false }
    if (p === 'informatica') return { ...base, has_access: true, can_control: true, is_authority: true, is_informatica: true }
    if (p === 'coordinador') return { ...base, has_access: true, can_control: true, is_authority: true, is_coordinator: true }
    if (p === 'delegado') return { ...base, has_access: true, can_control: true, is_delegate: true }
    if (p === 'receptor' || p === 'receptor_roja') return { ...base, has_access: true, is_receiver: true }
    return base
  }
  const control = () => access().can_control
  const myStation = () => (profile() === 'receptor_roja' ? S.redDirect : S.stations[0])
  const alertStations = (alertId) => (alertId === AL.real ? S.stations : alertId === AL.simulacro ? [S.drillStation] : alertId === AL.cerrada ? [S.doneStation] : [])
  const allStations = () => [...S.stations, S.redDirect, S.drillStation, S.doneStation]
  const alertOf = (id) => [S.real, S.drill, S.closed].find((a) => a.id === id)
  const needsConfirmation = (s) => s.state === 'pendiente' || (s.level === 'roja' && s.state === 'recibida')

  function activeItem(s) {
    const a = alertOf(s.alert_id)
    return {
      alert_id: a.id,
      alert_station_id: s.id,
      code: a.code,
      kind: a.kind,
      alert_status: a.status,
      station_name: s.station_name,
      level: s.level,
      state: s.state,
      direct_red: s.direct_red,
      description: a.description,
      collaboration_needed: a.collaboration_needed,
      requesting_station_name: a.requesting_station_name,
      reference_point: a.reference_point,
      location_url: a.location_url,
      latitude: a.latitude,
      longitude: a.longitude,
      general_instructions: a.general_instructions,
      red_instructions: s.red_instructions,
      level_since: s.level_since,
      issued_at: a.issued_at,
      responsible_name: s.responsible_name,
      sheet_status: s.sheet_status,
      lifted_at: s.lifted_at,
      lifted_level: s.lifted_level,
      needs_confirmation: needsConfirmation(s),
      needs_return: s.state === 'desplazandose' && s.lifted_at !== null,
    }
  }

  function detailFor(alertId) {
    const a = alertOf(alertId)
    if (!a) return null
    if (control()) {
      const sts = [...alertStations(alertId)]
      const sheet = sts.filter((s) => s.sheet_status === 'enviada')
      return {
        alert: a,
        can_control: true,
        stations: sts,
        totals: {
          units: sts.reduce((n, s) => n + s.totals.units, 0),
          personnel: sts.reduce((n, s) => n + s.totals.personnel, 0),
          water_liters: sts.reduce((n, s) => n + s.totals.water_liters, 0),
          stations_with_sheet: sheet.length,
        },
      }
    }
    const mine = alertId === AL.real ? [myStation()] : alertId === AL.simulacro && profile() === 'receptor' ? [S.drillStation] : []
    if (!mine.length) return { error: 'forbidden' }
    return { alert: a, can_control: false, stations: mine, totals: null }
  }

  const events = (alertId) => [
    { id: 1, event_type: 'creada', station_name: null, actor_name: 'Laura Fernández', old_state: null, new_state: 'borrador', detail: null, created_at: iso(-42) },
    { id: 2, event_type: 'emitida', station_name: null, actor_name: 'Laura Fernández', old_state: 'borrador', new_state: 'activa', detail: null, created_at: iso(-40) },
    { id: 3, event_type: 'recibida', station_name: NAMES[1], actor_name: 'Jorge Pereyra', old_state: 'pendiente', new_state: 'preparando', detail: null, created_at: iso(-30) },
    { id: 4, event_type: 'sin_respuesta', station_name: NAMES[2], actor_name: null, old_state: 'pendiente', new_state: 'sin_respuesta', detail: null, created_at: iso(-7) },
  ].map((e) => ({ ...e, id: `${alertId.slice(-2)}-${e.id}` }))

  const report = (alertId) => {
    const a = alertOf(alertId)
    const sts = alertStations(alertId)
    return {
      alert: a,
      generated_at: iso(0),
      stations: sts.map((s) => {
        const { station_phone, station_whatsapp, ...rest } = s
        void station_phone
        void station_whatsapp
        return { ...rest, yellow_response_seconds: 95, red_response_seconds: s.level === 'roja' ? 40 : null, notices: { sent: 5, processed: 4, failed: 1, total: 5 } }
      }),
      totals: { stations: sts.length, yellow_stations: sts.filter((s) => s.level === 'amarilla').length, red_stations: sts.filter((s) => s.level === 'roja').length, moved_units: 3, moved_personnel: 13, moved_water_liters: 7600, offered_units: 3, offered_personnel: 13, offered_water_liters: 7600, no_response: 1, contacts: 1 },
      timeline: events(alertId).map(({ id, ...e }) => (void id, e)),
    }
  }

  const listItem = (a) => {
    const sts = alertStations(a.id)
    const ctl = control()
    return {
      id: a.id,
      code: a.code,
      kind: a.kind,
      status: a.status,
      description: a.description,
      requesting_station_name: a.requesting_station_name,
      created_by_name: a.created_by_name,
      created_at: a.created_at,
      issued_at: a.issued_at,
      finalized_at: a.finalized_at,
      counts: ctl ? counts(sts) : null,
      my_stations: ctl ? null : sts.slice(0, 1).map((s) => ({ id: s.id, station_name: s.station_name, level: s.level, state: s.state, lifted_at: s.lifted_at })),
    }
  }

  const stationsOverview = () =>
    tables.stations.map((st, i) => ({
      id: st.id,
      name: st.name,
      code: st.code,
      region_id: st.region_id,
      phone: st.phone,
      whatsapp_phone: st.whatsapp_phone,
      status: st.status,
      vehicles_ready: 3 + (i % 3),
      receivers: i % 2 === 0 ? [{ profile_id: PROF.exm, name: 'María Gómez', outside_station: false }, { profile_id: PROF.secre, name: 'Sofía Díaz', outside_station: i === 4 }] : [],
    }))

  const candidates = () =>
    tables.profiles.slice(0, 6).map((p, i) => ({ profile_id: p.id, full_name: p.full_name, position: i % 2 ? 'Jefe de cuerpo' : 'Presidente', rank: null, phone: '3573 42' + (1000 + i), in_station: i < 4, configured: i < 2, control: i === 5 }))

  async function handle({ request, path, json: rawJson }) {
    if (!path.startsWith('/rest/v1/rpc/regional_alert_')) return false
    const fn = path.split('/').pop()
    let body = {}
    try {
      body = request.postDataJSON() ?? {}
    } catch {}
    calls.push({ fn, body })
    const json = (b, status = 200) => {
      inflight.push(rawJson(b, status))
      return true
    }
    const fail = (message, code = '42501', status = 403) => json({ code, message, details: null, hint: null }, status)
    const a = access()

    switch (fn) {
      case 'regional_alert_my_access':
        return json(a)
      case 'regional_alert_my_active': {
        // Las pruebas pueden sumar un simulacro más (S.withDrill) o dar la convocatoria por levantada (S.lifted).
        if (S.lifted) return json([])
        const mine = profile() === 'receptor' ? [S.stations[0]] : profile() === 'receptor_roja' ? [S.redDirect] : []
        if (mine.length && S.withDrill) mine.push(S.drillStation)
        return json(mine.map(activeItem))
      }
      case 'regional_alert_create': {
        if (!control()) return fail('Solo la Coordinación Regional puede crear convocatorias.')
        const drill = body.p_payload?.kind === 'simulacro'
        return json({ id: drill ? AL.simulacro : AL.real, code: drill ? S.drill.code : S.real.code, status: body.p_issue ? 'activa' : 'borrador' })
      }
      case 'regional_alert_mark_seen':
        return json({ ok: true, first_time: false })
      case 'regional_alert_list': {
        if (!a.has_access) return fail('No tenés permiso para ver las convocatorias.')
        const wanted = body.p_kind
        const items = [S.real, S.drill, S.closed].filter((x) => x.kind === wanted && (body.p_history ? x.finalized_at : !x.finalized_at))
        const visibleToMe = control() ? items : items.filter((x) => (x.id === AL.real && profile() === 'receptor') || (x.id === AL.real && profile() === 'receptor_roja') || (x.id === AL.simulacro && profile() === 'receptor'))
        return json(visibleToMe.map(listItem))
      }
      case 'regional_alert_get': {
        const d = detailFor(body.p_alert)
        if (!d) return fail('No encontramos la convocatoria.', 'P0002', 404)
        if (d.error) return fail('No tenés acceso a esta convocatoria.')
        return json(d)
      }
      case 'regional_alert_events_list':
        return json(control() ? events(body.p_alert) : [])
      case 'regional_alert_stations_overview':
        return a.is_authority ? json(stationsOverview()) : fail('Solo la Coordinación Regional configura los receptores.')
      case 'regional_alert_station_candidates':
        return a.is_authority ? json(candidates()) : fail('Solo la Coordinación Regional configura los receptores.')
      case 'regional_alert_profile_directory':
        return json(tables.profiles.slice(0, 5).map((p) => ({ profile_id: p.id, full_name: p.full_name, position: 'Jefe de cuerpo', station_name: NAMES[0], phone: '3573 421000' })))
      case 'regional_alert_list_delegates':
        return a.is_authority
          ? json([
              { id: crypto.randomUUID(), profile_id: PROF.secre, name: 'Sofía Díaz', granted_at: iso(-60 * 24 * 12), granted_by_name: 'Laura Fernández', note: 'Guardia de fin de semana', revoked_at: null, revoked_by_name: null, active: true },
              { id: crypto.randomUUID(), profile_id: PROF.jefe, name: 'Ricardo Molina', granted_at: iso(-60 * 24 * 40), granted_by_name: 'Laura Fernández', note: null, revoked_at: iso(-60 * 24 * 3), revoked_by_name: 'Laura Fernández', active: false },
            ])
          : fail('Solo la Coordinación Regional administra delegados.')
      case 'regional_alert_station_vehicles':
        return json([
          { id: 'c1000000-0000-4000-8000-000000000001', internal_code: 'AB-101', plate: 'AB123CD', vehicle_type: 'Autobomba', water_capacity_liters: 4000, crew_capacity: 6, in_sheet: false },
          { id: 'c1000000-0000-4000-8000-000000000002', internal_code: 'CT-202', plate: 'AC456EF', vehicle_type: 'Camioneta', water_capacity_liters: 600, crew_capacity: 3, in_sheet: false },
        ])
      case 'regional_alert_acknowledge': {
        const s = allStations().find((x) => x.id === body.p_alert_station)
        if (!s) return fail('No encontramos el aviso.', 'P0002', 404)
        const already = !needsConfirmation(s)
        if (!already) {
          s.state = s.level === 'roja' ? 'roja_recibida' : 'preparando'
          s.responsible_name = tables.profiles.find((p) => p.id === PROF[who()])?.full_name ?? 'Persona receptora'
          s.responsible_at = iso(0)
          s.version += 1
        }
        return json({ ok: true, already, state: s.state, level: s.level, responsible_name: s.responsible_name, by_me: true })
      }
      case 'regional_alert_save_sheet': {
        const s = allStations().find((x) => x.id === body.p_alert_station)
        if (!s) return fail('No encontramos el aviso.', 'P0002', 404)
        s.sheet_status = 'borrador'
        s.sheet_version += 1
        return json({ ok: true, sheet_version: s.sheet_version, sheet_status: s.sheet_status })
      }
      case 'regional_alert_submit_sheet': {
        const s = allStations().find((x) => x.id === body.p_alert_station)
        if (!s) return fail('No encontramos el aviso.', 'P0002', 404)
        s.sheet_status = 'enviada'
        s.state = s.level === 'roja' ? s.state : 'ficha_enviada'
        return json({ ok: true, already: false, sheet_status: s.sheet_status, state: s.state })
      }
      case 'regional_alert_mark_moving': {
        const s = allStations().find((x) => x.id === body.p_alert_station)
        if (!s) return fail('No encontramos el aviso.', 'P0002', 404)
        s.state = 'desplazandose'
        return json({ ok: true, already: false, state: s.state })
      }
      case 'regional_alert_confirm_return': {
        const s = allStations().find((x) => x.id === body.p_alert_station)
        if (!s) return fail('No encontramos el aviso.', 'P0002', 404)
        s.state = 'retorno'
        return json({ ok: true, already: false, state: s.state, archived: false })
      }
      case 'regional_alert_register_contact': {
        const s = allStations().find((x) => x.id === body.p_alert_station)
        if (!s) return fail('No encontramos el aviso.', 'P0002', 404)
        s.pending_contact_since = null
        return json({ ok: true, resolved: true })
      }
      case 'regional_alert_report_view': {
        if (!(control() || a.has_report_access)) return fail('No tenés acceso al informe.')
        return alertOf(body.p_alert) ? json(report(body.p_alert)) : fail('No encontramos la convocatoria.', 'P0002', 404)
      }
      case 'regional_alert_report_download':
        return control() ? json(report(body.p_alert)) : fail('No tenés permiso para descargar el informe.')
      case 'regional_alert_my_history':
        return json([
          { alert_id: AL.cerrada, code: S.closed.code, kind: 'real', status: 'finalizada', description: S.closed.description, finalized_at: S.closed.finalized_at, station_name: NAMES[1], can_view: false, can_download: false, access: null },
          { alert_id: AL.real, code: 'AR-2026-0003', kind: 'real', status: 'archivada', description: 'Incendio de basural.', finalized_at: iso(-60 * 24 * 20), station_name: NAMES[1], can_view: true, can_download: false, access: { status: 'otorgado', can_view: true, can_download: false, expires_at: iso(60 * 20), requested_at: iso(-60 * 4) } },
        ])
      case 'regional_alert_report_access_list':
        return a.is_authority
          ? json([
              { id: 'e8000000-0000-4000-8000-000000000001', alert_id: AL.cerrada, alert_code: S.closed.code, alert_kind: 'real', station_name: NAMES[1], requested_by: PROF.jefe, requested_by_name: 'Ricardo Molina', requested_at: iso(-90), request_note: 'Necesito el informe para la reunión de comisión.', status: 'pendiente', can_view: false, can_download: false, decided_by_name: null, decided_at: null, expires_at: null, active: false },
            ])
          : json([])
      default:
        // Acciones de escritura que estas pruebas no recorren: se contestan como la base cuando sale bien.
        return json({ ok: true })
    }
  }

  return { handle, flush: () => Promise.all(inflight.splice(0)), calls, state: S }
}
