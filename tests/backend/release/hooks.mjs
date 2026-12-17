// Redirige los imports remotos de las Edge Functions a falsos en memoria, para correr las funciones REALES en Node:
// supabase-js (esm.sh) al Supabase falso (fake-supabase.mjs) y web-push (npm:) al web-push falso (fake-webpush.mjs).
const STUB = new URL('./fake-supabase.mjs', import.meta.url).href
const WEBPUSH_STUB = new URL('./fake-webpush.mjs', import.meta.url).href

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('https://esm.sh/@supabase/supabase-js')) return { url: STUB, shortCircuit: true }
  if (specifier.startsWith('npm:web-push')) return { url: WEBPUSH_STUB, shortCircuit: true }
  // Las librerías puras de la aplicación (frontend/src/lib) importan sus vecinas sin extensión, como lo hace Vite: acá se resuelven a .ts.
  if (/^\.{1,2}\//.test(specifier) && !/\.[a-z]+$/i.test(specifier)) {
    try {
      return await nextResolve(`${specifier}.ts`, context)
    } catch {
      // no es un .ts: se resuelve como siempre
    }
  }
  return nextResolve(specifier, context)
}
