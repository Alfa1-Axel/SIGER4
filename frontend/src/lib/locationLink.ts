// Enlace de ubicación de una convocatoria. La persona solo pega el enlace que le pasan (Google Maps, Apple Maps, Waze u otro): no se
// le pide latitud ni longitud. Si el enlace trae unas coordenadas inequívocas se las toma para guardarlas por dentro (informes,
// mapa a futuro); si no, se guarda solo el enlace. Un enlace corto (maps.app.goo.gl, ul.waze.com...) no se puede resolver desde el
// navegador y se guarda tal cual: abre bien igual.
//
import { buildMapsUrl } from './contact'

// Solo funciones puras, sin red: las prueba `npm run test:release` en Node.

export type LocationProvider = 'google' | 'apple' | 'waze' | 'otro'

export interface ParsedLocation {
  url: string
  provider: LocationProvider
  // "Google Maps", "Apple Maps", "Waze" o "el mapa": para el texto del botón que abre el enlace.
  providerLabel: string
  latitude: number | null
  longitude: number | null
}

export type LocationParseResult = { ok: true; value: ParsedLocation } | { ok: false; reason: string }

export const LOCATION_URL_MAX = 500

const PROVIDER_LABEL: Record<LocationProvider, string> = { google: 'Google Maps', apple: 'Apple Maps', waze: 'Waze', otro: 'el mapa' }

export function providerLabel(provider: LocationProvider): string {
  return PROVIDER_LABEL[provider]
}

export function providerOf(host: string): LocationProvider {
  const h = host.toLowerCase().replace(/^www\./, '')
  if (h === 'maps.app.goo.gl' || h === 'goo.gl' || h === 'g.co' || /^maps\.google\.[a-z.]+$/.test(h) || /^google\.[a-z.]+$/.test(h)) return 'google'
  if (h === 'maps.apple.com') return 'apple'
  if (h === 'waze.com' || h.endsWith('.waze.com')) return 'waze'
  return 'otro'
}

// Dos números separados por coma, dentro del rango de la Tierra. (0, 0) se descarta: es el valor que dejan los programas cuando no
// hay ubicación.
function pairFrom(text: string | null | undefined): { lat: number; lng: number } | null {
  if (!text) return null
  const match = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text)
  if (!match) return null
  const lat = Number(match[1])
  const lng = Number(match[2])
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null
  if (lat === 0 && lng === 0) return null
  return { lat, lng }
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6

function decode(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

// Coordenadas que el enlace trae de forma inequívoca; null si no hay o si hay duda.
export function coordinatesFromUrl(url: URL): { latitude: number; longitude: number } | null {
  const provider = providerOf(url.hostname)
  const whole = decode(url.pathname + url.search + url.hash)
  const param = (name: string) => decode(url.searchParams.get(name) ?? '')

  let found: { lat: number; lng: number } | null = null
  if (provider === 'google' || provider === 'otro') {
    // Lo más preciso: el punto marcado (!3d<lat>!4d<lng>), antes que el centro del mapa (@lat,lng,zoom).
    const marked = /!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/.exec(whole)
    if (marked) found = pairFrom(`${marked[1]},${marked[2]}`)
    if (!found) {
      for (const name of ['q', 'query', 'destination', 'll', 'center']) {
        found = pairFrom(param(name))
        if (found) break
      }
    }
    if (!found) {
      const center = /@(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)(?:,|\/|$)/.exec(whole)
      if (center) found = pairFrom(`${center[1]},${center[2]}`)
    }
  } else if (provider === 'apple') {
    for (const name of ['ll', 'daddr', 'coordinate', 'q', 'sll']) {
      found = pairFrom(param(name))
      if (found) break
    }
  } else if (provider === 'waze') {
    found = pairFrom(param('ll')) ?? pairFrom(param('to').replace(/^ll\./i, '')) ?? pairFrom(param('q'))
  }
  return found ? { latitude: round6(found.lat), longitude: round6(found.lng) } : null
}

// Lo que se pega en el campo. Vacío no es un error: el enlace es opcional (quien lo manda decide si lo tiene).
export function parseLocationLink(raw: string | null | undefined): LocationParseResult | null {
  const text = (raw ?? '').trim()
  if (!text) return null
  if (/\s/.test(text)) return { ok: false, reason: 'El enlace no puede tener espacios. Pegá solo el enlace del mapa.' }
  if (text.length > LOCATION_URL_MAX) return { ok: false, reason: `El enlace es demasiado largo (máximo ${LOCATION_URL_MAX} caracteres).` }
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return { ok: false, reason: 'No parece un enlace. Pegá el enlace que te pasaron desde Google Maps, Apple Maps o Waze.' }
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, reason: 'El enlace tiene que empezar con http:// o https://.' }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(url.hostname)) return { ok: false, reason: 'No parece un enlace. Pegá el enlace que te pasaron desde Google Maps, Apple Maps o Waze.' }
  const provider = providerOf(url.hostname)
  const coordinates = coordinatesFromUrl(url)
  const normalized = withScheme
  if (normalized.length > LOCATION_URL_MAX) return { ok: false, reason: `El enlace es demasiado largo (máximo ${LOCATION_URL_MAX} caracteres).` }
  return { ok: true, value: { url: normalized, provider, providerLabel: providerLabel(provider), latitude: coordinates?.latitude ?? null, longitude: coordinates?.longitude ?? null } }
}

// Para mostrar un enlace ya guardado: solo se devuelve si es http(s) (nunca se arma un enlace sin revisar en la pantalla).
export function safeLocationLink(raw: string | null | undefined): ParsedLocation | null {
  const parsed = parseLocationLink(raw)
  return parsed && parsed.ok ? parsed.value : null
}

function hasCoordinates(lat: number | null | undefined, lng: number | null | undefined): boolean {
  return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)
}

// El enlace que se abre con el botón de ubicación: el de la convocatoria, o uno armado con las coordenadas guardadas (convocatorias
// anteriores). Nunca un enlace sin revisar: solo http(s).
export function locationTarget(locationUrl: string | null | undefined, latitude: number | null | undefined, longitude: number | null | undefined): { href: string; label: string } | null {
  const parsed = safeLocationLink(locationUrl)
  if (parsed) return { href: parsed.url, label: parsed.providerLabel }
  if (hasCoordinates(latitude, longitude)) {
    const href = buildMapsUrl(`${latitude},${longitude}`)
    if (href) return { href, label: 'Google Maps' }
  }
  return null
}

