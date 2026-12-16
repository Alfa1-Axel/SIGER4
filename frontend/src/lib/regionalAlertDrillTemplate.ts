// Simulacro rápido: los datos con que arranca un simulacro y cómo se convierten en una convocatoria de tipo "simulacro".
//
// Es el ÚNICO lugar donde viven los textos iniciales: la pantalla del simulacro rápido los muestra, la persona puede cambiarlos solo
// para esa corrida ("Modificar datos del simulacro") y de acá sale lo que se manda a la base. No se guardan en la base de datos a
// propósito: cambiar un texto inicial es un cambio de la aplicación, no un dato de operación (ver docs/alertas-regionales.md).
//
// Un simulacro usa los mismos campos de una convocatoria real y la base lo marca como `simulacro`: por eso nunca se mezcla con una
// real en listas, contadores ni informes. Los datos del escenario se reparten en los campos que ya existen:
//   título + tipo + localidad  → "Qué ocurre"
//   mensaje operativo          → "Colaboración necesaria"
//   localidad                  → "Referencia o indicaciones"
//
// Solo funciones puras: las prueba `npm run test:release` en Node.
import type { CreateAlertInput, CreateStationInput } from './api/regionalAlerts'
import { parseLocationLink } from './locationLink'

export const DRILL_REQUESTING = 'Coordinación Regional'

export interface DrillScenario {
  title: string
  type: string
  locality: string
  message: string
  locationUrl: string
}

export const DRILL_DEFAULTS: Readonly<DrillScenario> = {
  title: 'Simulacro de convocatoria regional',
  type: 'IIFF',
  locality: 'Villa del Rosario',
  message: 'Ejercicio de comunicación de la Coordinación Regional. Confirmá la recepción y recorré los pasos del aviso en tu pantalla, incluida la ficha de recursos. Es solo un ejercicio: no se debe movilizar ningún recurso real.',
  locationUrl: '',
}

export function defaultDrillScenario(): DrillScenario {
  return { ...DRILL_DEFAULTS }
}

// Límites de la base (regional_alerts: descripción 1000, colaboración 1000, referencia 300, enlace 500).
const LIMITS = { title: 120, type: 40, locality: 120, message: 900 }

export function drillScenarioProblem(scenario: DrillScenario): string | null {
  const title = scenario.title.trim()
  const type = scenario.type.trim()
  if (title.length < 3) return 'Escribí un título para el simulacro.'
  if (title.length > LIMITS.title) return `El título no puede superar los ${LIMITS.title} caracteres.`
  if (type.length > LIMITS.type) return `El tipo no puede superar los ${LIMITS.type} caracteres.`
  if (scenario.locality.trim().length > LIMITS.locality) return `La localidad no puede superar los ${LIMITS.locality} caracteres.`
  if (scenario.message.trim().length < 3) return 'Escribí el mensaje del simulacro.'
  if (scenario.message.trim().length > LIMITS.message) return `El mensaje no puede superar los ${LIMITS.message} caracteres.`
  const link = parseLocationLink(scenario.locationUrl)
  if (link && !link.ok) return link.reason
  return null
}

// "Simulacro de convocatoria regional — IIFF en Villa del Rosario": lo primero que se lee en la lista y en el aviso.
export function drillHeadline(scenario: DrillScenario): string {
  const type = scenario.type.trim()
  const locality = scenario.locality.trim()
  const what = [type, locality ? `en ${locality}` : ''].filter(Boolean).join(' ')
  return what ? `${scenario.title.trim()} — ${what}` : scenario.title.trim()
}

export function buildDrillPayload(scenario: DrillScenario, stations: CreateStationInput[]): CreateAlertInput {
  const link = parseLocationLink(scenario.locationUrl)
  const location = link && link.ok ? link.value : null
  const locality = scenario.locality.trim()
  return {
    kind: 'simulacro',
    description: drillHeadline(scenario),
    requesting_station_id: null,
    requesting_station_name: DRILL_REQUESTING,
    collaboration_needed: scenario.message.trim(),
    reference_point: locality || undefined,
    latitude: location?.latitude ?? null,
    longitude: location?.longitude ?? null,
    location_url: location?.url,
    stations,
  }
}
