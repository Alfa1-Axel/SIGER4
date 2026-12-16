// Redirige los imports remotos de las Edge Functions a falsos en memoria, para correr las funciones REALES en Node:
// supabase-js (esm.sh) al Supabase falso (fake-supabase.mjs) y web-push (npm:) al web-push falso (fake-webpush.mjs).
const STUB = new URL('./fake-supabase.mjs', import.meta.url).href
const WEBPUSH_STUB = new URL('./fake-webpush.mjs', import.meta.url).href

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('https://esm.sh/@supabase/supabase-js')) return { url: STUB, shortCircuit: true }
  if (specifier.startsWith('npm:web-push')) return { url: WEBPUSH_STUB, shortCircuit: true }
  return nextResolve(specifier, context)
}
