// SIGER4 - Edge Function: admin-create-user
//
// Reemplaza el flujo de auto-registro (RegistroPage + link_invited_profile,
// retirado por riesgo de account takeover: cualquiera podia hacer signUp con
// el email de un futuro invitado antes que la persona real, y quedarse el
// perfil cuando el admin lo creaba). El alta de usuarios la hace un conjunto
// acotado de roles (ver matriz de permisos abajo), nunca el propio usuario.
//
// Revision 2026-08: la función ahora crea el usuario, el perfil Y sus roles/
// scope en un solo paso server-side. Antes el frontend llamaba por separado a
// addRole()/addScope() (RLS de user_roles/user_scopes), pero esas tablas solo
// permiten escritura a is_informatica_r4() — director_escuela y
// jefe_cuerpo_activo nunca iban a poder asignar roles aunque pudieran crear
// el perfil. Mover todo a esta función (service_role, con su propia
// validación de matriz de permisos) es lo que realmente habilita "Director de
// Escuela y jefe_cuerpo_activo pueden crear usuarios".
//
// Matriz de permisos (autorización real, no solo de UI):
//   - informatica_r4 / integrante_informatica: cualquier rol, cualquier
//     región/cuartel.
//   - director_escuela: cualquier rol EXCEPTO informatica_r4/integrante_informatica,
//     coordinador_regional (Alertas Regionales, v1.21.0) y los roles de Avales regionales (coordinador_escuela, secretario_escuela,
//     coordinador_departamento_escuela), que asigna solo Informática.
//     Cualquier región/cuartel.
//   - jefe_cuerpo_activo: solo puede crear usuarios para SU PROPIO cuartel
//     (profiles.station_id del creador), y solo puede asignar los roles
//     presidente_cuartel, usuario_carga_cuartel, secretario_comision,
//     administrativo, invitado (nunca jefe_cuerpo_activo ni ningún rol
//     regional/escuela/informática).
//   - coordinador_departamento (v1.17.0): puede dar de alta usuarios nuevos SOLO con el rol
//     miembro_departamento y SOLO en departamentos que él coordina (activos). La cuenta queda con
//     alcance Regional (el de su propio perfil) y sin cuartel; el pedido no puede traer otro rol,
//     otro alcance ni otro departamento (se rechaza, no se corrige). Tope: 30 altas por día. Lo
//     comprueba _shared/delegatedMemberCreation.ts acá y de nuevo la base
//     (record_delegated_member_creation(), migración 0120), y la RLS de department_members impide
//     sumar a un departamento ajeno (la pertenencia se inserta con la sesión del propio coordinador).
//   - Cualquier otro rol: sin permiso, 403.
//
// Flujo:
//   1. Valida que quien invoca esta funcion tiene permiso segun la matriz.
//   2. Valida que los roles pedidos están permitidos para ese creador (y, si
//      es jefe_cuerpo_activo, que el station_id pedido es el suyo propio).
//   3. Crea el usuario en Supabase Auth con auth.admin.createUser() (requiere
//      service_role; nunca se expone esa clave al frontend) con el email
//      normalizado y una contraseña temporal, con el email ya confirmado
//      (email_confirm: true) porque es un admin quien da de alta, no un
//      desconocido.
//   4. Crea la fila en "profiles" ya vinculada (auth_user_id set desde el
//      inicio, nunca null), sus roles (user_roles) y su alcance (user_scopes)
//      via service_role, en un solo paso atómico en la práctica (si algo
//      falla a mitad de camino, se revierte lo ya creado).
//   5. Si el email ya existe en Auth, no crea una cuenta duplicada ni pisa
//      nada: responde un error claro.
//
// El admin comparte la contraseña temporal por un canal seguro (no queda
// guardada en ningun lado del sistema); el usuario debe cambiarla en su
// primer ingreso (ver nota en el frontend).
//
// Despliegue: `supabase functions deploy admin-create-user`.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'
import {
  COORDINATOR_ROLE,
  DELEGATED_DAILY_LIMIT,
  DELEGATED_ROLE,
  checkDelegatedMemberRequest,
} from '../_shared/delegatedMemberCreation.ts'
import type { CoordinatedDepartment } from '../_shared/delegatedMemberCreation.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

type RoleKey =
  | 'informatica_r4'
  | 'integrante_informatica'
  | 'director_escuela'
  | 'instructor'
  | 'coordinador_escuela'
  | 'secretario_escuela'
  | 'coordinador_departamento_escuela'
  | 'secretario_regional'
  | 'coordinador_regional'
  | 'coordinador_departamento'
  | 'miembro_departamento'
  | 'presidente_cuartel'
  | 'jefe_cuerpo_activo'
  | 'usuario_carga_cuartel'
  | 'secretario_comision'
  | 'administrativo'
  | 'invitado'

type ScopeType = 'system' | 'region' | 'subsede' | 'station' | 'escuela'

const ALL_ROLES: RoleKey[] = [
  'informatica_r4',
  'integrante_informatica',
  'director_escuela',
  'instructor',
  'coordinador_escuela',
  'secretario_escuela',
  'coordinador_departamento_escuela',
  'secretario_regional',
  'coordinador_regional',
  'coordinador_departamento',
  'miembro_departamento',
  'presidente_cuartel',
  'jefe_cuerpo_activo',
  'usuario_carga_cuartel',
  'secretario_comision',
  'administrativo',
  'invitado',
]

const INFORMATICA_ROLES: RoleKey[] = ['informatica_r4', 'integrante_informatica']

// Roles que dan acceso a Avales regionales de Escuela (0094/0095). Solo
// Informática los asigna: director_escuela no figura en la matriz de
// permisos de Avales, así que tampoco puede repartir ese acceso.
const SCHOOL_AVALES_ROLES: RoleKey[] = ['coordinador_escuela', 'secretario_escuela', 'coordinador_departamento_escuela']

// Coordinador Regional (0123, Alertas Regionales): convoca y moviliza cuarteles, así que solo Informática asigna este rol.
const REGIONAL_ALERT_ROLES: RoleKey[] = ['coordinador_regional']

// Roles de departamento (0105/0106): van con sus departamentos, que asigna
// solo Informática (departments y department_members).
const DEPARTMENT_ROLES: RoleKey[] = ['coordinador_departamento', 'miembro_departamento']

// Roles que un jefe_cuerpo_activo puede asignar (confirmado explícitamente:
// nunca su propio rol, nunca nada regional/escuela/informática).
// 'administrativo' se retiró como rol asignable (ver
// 0043_remove_administrativo_role_ui.sql) — se mantiene en RoleKey/ALL_ROLES
// porque el valor sigue existiendo en el enum de Postgres, pero ya no se
// ofrece para asignar a nadie nuevo.
const JEFE_CUERPO_ACTIVO_ASSIGNABLE_ROLES: RoleKey[] = [
  'presidente_cuartel',
  'usuario_carga_cuartel',
  'secretario_comision',
  'invitado',
]

interface CreateUserBody {
  email: string
  password: string
  full_name: string
  rank?: string | null
  region_id?: string | null
  station_id?: string | null
  roles: RoleKey[]
  // Solo para el alta de un Miembro de Departamento por su coordinador (v1.17.0).
  department_ids?: string[]
  scope: {
    scope_type: ScopeType
    region_id?: string | null
    subsede_id?: string | null
    station_id?: string | null
  }
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  })
}

// Loguea el detalle real del error en los logs de la función (Supabase
// Dashboard → Edge Functions → admin-create-user → Logs) y devuelve un
// mensaje claro al frontend, SIN exponer nunca detalles internos sensibles
// (nombres de columnas/constraints de Postgres pueden filtrar estructura
// interna; se resumen server-side, el log completo queda solo en Supabase).
function logAndRespond(step: string, err: unknown, fallbackMessage: string, status = 500): Response {
  const detail = err instanceof Error ? err.message : JSON.stringify(err)
  console.error(`[admin-create-user] Falló en "${step}": ${detail}`)
  return jsonResponse({ error: fallbackMessage, step }, status)
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS_HEADERS })
  if (req.method !== 'POST') return jsonResponse({ error: 'Método no permitido.' }, 405)

  // Envuelve TODO el cuerpo en try/catch: sin esto, un throw inesperado (no
  // un {error} de Supabase, sino una excepción JS real — ej. acceder a una
  // propiedad de undefined) se escapa como un 500 crudo de la plataforma sin
  // ningún detalle ni en el log ni en la respuesta. Con esto, cualquier
  // fallo no anticipado también queda logueado y responde un mensaje claro.
  try {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SUPABASE_SERVICE_ROLE_KEY) {
      console.error('[admin-create-user] Faltan variables de entorno: SUPABASE_URL/SUPABASE_ANON_KEY/SUPABASE_SERVICE_ROLE_KEY.')
      return jsonResponse({ error: 'Función no configurada: faltan variables de Supabase.' }, 500)
    }

    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return jsonResponse({ error: 'No autenticado.' }, 401)

    const supabaseAsUser = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    })
    const { data: userData, error: userError } = await supabaseAsUser.auth.getUser()
    if (userError || !userData?.user) return logAndRespond('auth.getUser', userError, 'No autenticado.', 401)

    const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

    // Resuelve el perfil y los roles reales del que invoca (bajo service_role,
    // pero filtrando por auth_user_id real — nunca confía en nada que mande el
    // frontend sobre quién es el actor).
    const { data: actorProfile, error: actorProfileError } = await supabaseAdmin
      .from('profiles')
      .select('id, station_id, region_id, is_active')
      .eq('auth_user_id', userData.user.id)
      .maybeSingle()
    if (actorProfileError) return logAndRespond('resolver perfil del actor', actorProfileError, 'No pudimos verificar tu perfil. Reintentá en unos segundos.')
    if (!actorProfile || !actorProfile.is_active) return jsonResponse({ error: 'No tenés permiso para crear usuarios.' }, 403)

    const { data: actorRoleRows, error: actorRolesError } = await supabaseAdmin
      .from('user_roles')
      .select('role')
      .eq('profile_id', actorProfile.id)
    if (actorRolesError) return logAndRespond('resolver roles del actor', actorRolesError, 'No pudimos verificar tus permisos. Reintentá en unos segundos.')
    const actorRoles = new Set((actorRoleRows ?? []).map((r: { role: RoleKey }) => r.role))

    const isInformatica = actorRoles.has('informatica_r4') || actorRoles.has('integrante_informatica')
    const isDirectorEscuela = actorRoles.has('director_escuela')
    const isJefeCuerpoActivo = actorRoles.has('jefe_cuerpo_activo')
    const isDepartmentCoordinator = actorRoles.has(COORDINATOR_ROLE)
    const canCreateGeneral = isInformatica || isDirectorEscuela || isJefeCuerpoActivo

    if (!canCreateGeneral && !isDepartmentCoordinator) {
      return jsonResponse({ error: 'No tenés permiso para crear usuarios.' }, 403)
    }

    let body: CreateUserBody
    try {
      body = await req.json()
    } catch (err) {
      return logAndRespond('parsear body', err, 'Solicitud inválida.', 400)
    }

    if (!body.email || !body.full_name || !body.password) {
      return jsonResponse({ error: 'Faltan datos obligatorios (email, nombre, contraseña).' }, 400)
    }
    if (body.password.length < 8) {
      return jsonResponse({ error: 'La contraseña temporal debe tener al menos 8 caracteres.' }, 400)
    }
    const requestedRoles = body.roles ?? []
    if (requestedRoles.length === 0) {
      return jsonResponse({ error: 'Seleccioná al menos un rol para el usuario.' }, 400)
    }
    if (requestedRoles.some((r) => !ALL_ROLES.includes(r))) {
      return jsonResponse({ error: 'Rol inválido.' }, 400)
    }
    // Alta de un Miembro de Departamento por su coordinador: un camino aparte y
    // más estricto. Aplica a quien no es Informática, es coordinador y pide el rol
    // Miembro de Departamento (o no puede crear usuarios de otra forma). El alcance
    // lo decide el servidor: el pedido del coordinador no lo trae.
    const useDelegatedPath = !isInformatica && isDepartmentCoordinator && (requestedRoles.includes(DELEGATED_ROLE) || !canCreateGeneral)
    if (!useDelegatedPath && !body.scope?.scope_type) {
      return jsonResponse({ error: 'Falta el alcance del usuario.' }, 400)
    }

    let delegated: { departmentIds: string[]; departmentNames: string[]; regionId: string } | null = null
    if (useDelegatedPath) {
      const { data: coordinatedRows, error: coordinatedError } = await supabaseAdmin
        .from('departments')
        .select('id, name, is_active')
        .eq('coordinator_profile_id', actorProfile.id)
      if (coordinatedError) return logAndRespond('resolver departamentos del coordinador', coordinatedError, 'No pudimos verificar tus departamentos. Reintentá en unos segundos.')

      // Regional del coordinador: la de su perfil o, si no la tiene, la de su alcance Regional.
      let actorRegionId: string | null = actorProfile.region_id ?? null
      if (!actorRegionId) {
        const { data: regionScope } = await supabaseAdmin
          .from('user_scopes')
          .select('region_id')
          .eq('profile_id', actorProfile.id)
          .eq('scope_type', 'region')
          .not('region_id', 'is', null)
          .limit(1)
          .maybeSingle()
        actorRegionId = regionScope?.region_id ?? null
      }

      const check = checkDelegatedMemberRequest({
        actorIsActive: actorProfile.is_active,
        actorRoles: [...actorRoles],
        actorRegionId,
        coordinated: (coordinatedRows ?? []) as CoordinatedDepartment[],
        body,
      })
      if (!check.ok) return jsonResponse({ error: check.error }, check.status)
      delegated = { departmentIds: check.departmentIds, departmentNames: check.departmentNames, regionId: check.regionId }

      // Tope diario de altas por coordinador (la base lo repite).
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
      const { data: recent, error: recentError } = await supabaseAdmin
        .from('audit_logs')
        .select('record_id')
        .eq('actor_profile_id', actorProfile.id)
        .eq('action', 'delegated_create')
        .eq('table_name', 'profiles')
        .gt('created_at', since)
      if (recentError) return logAndRespond('contar altas del día', recentError, 'No pudimos verificar el límite de altas. Reintentá en unos segundos.')
      if (new Set((recent ?? []).map((r: { record_id: string }) => r.record_id)).size >= DELEGATED_DAILY_LIMIT) {
        return jsonResponse({ error: `Llegaste al tope de ${DELEGATED_DAILY_LIMIT} altas por día. Para dar de alta a más personas, pedile a Informática y Estadística.` }, 429)
      }
    }

    // Validacion de la matriz de permisos, server-side (la unica que importa —
    // la UI solo oculta opciones por comodidad, esto es lo que realmente
    // protege el sistema).
    if (!useDelegatedPath && !isInformatica) {
      if (requestedRoles.some((r) => INFORMATICA_ROLES.includes(r))) {
        return jsonResponse({ error: 'No tenés permiso para asignar roles de Informática.' }, 403)
      }
      if (requestedRoles.some((r) => REGIONAL_ALERT_ROLES.includes(r))) {
        return jsonResponse({ error: 'El rol Coordinador Regional (Alertas Regionales) lo asigna solo Informática.' }, 403)
      }
      if (requestedRoles.some((r) => SCHOOL_AVALES_ROLES.includes(r))) {
        return jsonResponse({ error: 'Los roles de Avales regionales (Coordinador/Secretario de Escuela, Coordinador de departamento interno) los asigna solo Informática.' }, 403)
      }
      if (requestedRoles.some((r) => DEPARTMENT_ROLES.includes(r))) {
        return jsonResponse({ error: 'Los roles Coordinador y Miembro de Departamento los asigna Informática, junto con sus departamentos. Cada coordinador también puede dar de alta miembros de su propio departamento.' }, 403)
      }
    }

    if (!useDelegatedPath && !isInformatica && !isDirectorEscuela && isJefeCuerpoActivo) {
      if (requestedRoles.some((r) => !JEFE_CUERPO_ACTIVO_ASSIGNABLE_ROLES.includes(r))) {
        return jsonResponse({ error: 'Como Jefe de Cuerpo Activo solo podés asignar roles de cuartel (no jefe_cuerpo_activo, ni roles regionales/escuela/informática).' }, 403)
      }
      if (!actorProfile.station_id) {
        return jsonResponse({ error: 'Tu perfil no tiene un cuartel asignado; no podés crear usuarios.' }, 403)
      }
      if (body.station_id !== actorProfile.station_id) {
        return jsonResponse({ error: 'Solo podés crear usuarios para tu propio cuartel.' }, 403)
      }
      if (body.scope.scope_type !== 'station' || body.scope.station_id !== actorProfile.station_id) {
        return jsonResponse({ error: 'El alcance del usuario debe ser tu propio cuartel.' }, 403)
      }
    }

    const email = normalizeEmail(body.email)

    const { data: existingProfile, error: existingProfileError } = await supabaseAdmin
      .from('profiles')
      .select('id')
      .eq('email', email)
      .maybeSingle()
    if (existingProfileError) return logAndRespond('verificar email existente', existingProfileError, 'No pudimos verificar el email. Reintentá en unos segundos.')
    if (existingProfile) {
      return jsonResponse(
        {
          error: delegated
            ? 'Ya existe un usuario con ese email. Si es una persona que ya usa SIGER4, pedile a Informática y Estadística que la sume a tu departamento.'
            : 'Ya existe un perfil con ese email.',
        },
        409,
      )
    }

    const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password: body.password,
      email_confirm: true,
    })
    if (createError || !created?.user) {
      const alreadyExists = (createError?.message ?? '').toLowerCase().includes('already registered')
      return logAndRespond(
        'auth.admin.createUser',
        createError ?? new Error('createUser no devolvió usuario'),
        alreadyExists ? 'Ese email ya tiene una cuenta de Auth (sin perfil vinculado). Contactá soporte.' : 'No se pudo crear la cuenta de acceso. Verificá el email y la contraseña.',
        alreadyExists ? 409 : 500,
      )
    }

    const { data: profile, error: profileError } = await supabaseAdmin
      .from('profiles')
      .insert({
        auth_user_id: created.user.id,
        full_name: body.full_name,
        email,
        rank: delegated ? (typeof body.rank === 'string' ? body.rank.trim().slice(0, 100) || null : null) : (body.rank ?? null),
        // Alta delegada: la Regional del coordinador y ningún cuartel, decididos acá.
        region_id: delegated ? delegated.regionId : (body.region_id ?? null),
        station_id: delegated ? null : (body.station_id ?? null),
        // La contraseña la definió (o generó) quien crea el usuario, no la
        // persona dueña de la cuenta — se fuerza que la cambie antes de poder
        // usar el resto de la app (ver migración 0034_must_change_password.sql
        // y CambiarPasswordPage en el frontend).
        must_change_password: true,
      })
      .select('*')
      .single()

    if (profileError) {
      // El perfil no se pudo crear (ej. constraint violado): revierte el alta
      // en Auth para no dejar una cuenta huerfana sin perfil.
      await supabaseAdmin.auth.admin.deleteUser(created.user.id)
      return logAndRespond('insertar profile', profileError, 'No se pudo crear el perfil del usuario (los datos institucionales). No se creó ninguna cuenta.')
    }

    const { error: rolesError } = await supabaseAdmin
      .from('user_roles')
      .insert((delegated ? [DELEGATED_ROLE as RoleKey] : requestedRoles).map((role) => ({ profile_id: profile.id, role })))
    if (rolesError) {
      await supabaseAdmin.from('profiles').delete().eq('id', profile.id)
      await supabaseAdmin.auth.admin.deleteUser(created.user.id)
      return logAndRespond('insertar user_roles', rolesError, 'No se pudieron asignar los roles. No se creó ninguna cuenta.')
    }

    const { error: scopeError } = await supabaseAdmin.from('user_scopes').insert(
      delegated
        ? { profile_id: profile.id, scope_type: 'region', region_id: delegated.regionId, subsede_id: null, station_id: null }
        : {
            profile_id: profile.id,
            scope_type: body.scope.scope_type,
            region_id: body.scope.region_id ?? null,
            subsede_id: body.scope.subsede_id ?? null,
            station_id: body.scope.station_id ?? null,
          },
    )
    if (scopeError) {
      await supabaseAdmin.from('user_roles').delete().eq('profile_id', profile.id)
      await supabaseAdmin.from('profiles').delete().eq('id', profile.id)
      await supabaseAdmin.auth.admin.deleteUser(created.user.id)
      return logAndRespond('insertar user_scopes', scopeError, 'No se pudo asignar el alcance. No se creó ninguna cuenta.')
    }

    if (delegated) {
      // Rollback de todo lo creado (la baja del perfil arrastra roles, alcance, pertenencias y avisos).
      const rollbackAccount = async () => {
        await supabaseAdmin.from('department_members').delete().eq('profile_id', profile.id)
        await supabaseAdmin.from('user_scopes').delete().eq('profile_id', profile.id)
        await supabaseAdmin.from('user_roles').delete().eq('profile_id', profile.id)
        await supabaseAdmin.from('profiles').delete().eq('id', profile.id)
        await supabaseAdmin.auth.admin.deleteUser(created.user.id)
      }

      // La pertenencia se inserta con la sesión del propio coordinador: la RLS de department_members
      // (coordinates_department) le impide sumar a un departamento que no coordina, y la base deja el
      // actor correcto en la Auditoría y en los avisos (no se avisa a sí mismo de su propia acción).
      const { error: memberError } = await supabaseAsUser
        .from('department_members')
        .insert(delegated.departmentIds.map((department_id) => ({ department_id, profile_id: profile.id })))
      if (memberError) {
        await rollbackAccount()
        return logAndRespond('insertar department_members', memberError, 'No se pudo sumar al nuevo miembro al departamento. No se creó ninguna cuenta.', 403)
      }

      // Comprobación y trazabilidad en la base (falla si la cuenta no quedó exactamente como la regla manda).
      const { error: recordError } = await supabaseAdmin.rpc('record_delegated_member_creation', {
        p_actor_profile_id: actorProfile.id,
        p_new_profile_id: profile.id,
        p_department_ids: delegated.departmentIds,
      })
      if (recordError) {
        await rollbackAccount()
        const limitReached = recordError.code === '54000'
        return logAndRespond(
          'record_delegated_member_creation',
          recordError,
          limitReached ? recordError.message : 'No se pudo registrar el alta. No se creó ninguna cuenta.',
          limitReached ? 429 : 500,
        )
      }
    }

    return jsonResponse({ profile })
  } catch (err) {
    return logAndRespond('excepción no controlada', err, 'Ocurrió un error inesperado creando el usuario.')
  }
})
