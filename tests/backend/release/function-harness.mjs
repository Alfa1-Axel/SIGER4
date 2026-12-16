// Carga una Edge Function REAL (backend/supabase/functions/<nombre>/index.ts; por defecto announce-release) en Node, con un Deno mínimo y el Supabase falso
// (el import remoto de supabase-js lo redirige hooks.mjs, que quien use este módulo tiene que haber registrado antes).
// Cada carga evalúa el módulo de nuevo: la función lee sus variables de entorno al arrancar, así que cada configuración
// necesita su propia instancia.
const FUNCTION_URL = new URL('../../../backend/supabase/functions/announce-release/index.ts', import.meta.url).href
let loads = 0

export async function loadFunction(env, name = 'announce-release') {
  const functionUrl = new URL(`../../../backend/supabase/functions/${name}/index.ts`, import.meta.url).href
  let handler = null
  globalThis.Deno = {
    env: { get: (key) => env[key] },
    serve: (h) => {
      handler = h
    },
  }
  await import(`${functionUrl}?carga=${++loads}`)
  return handler
}
