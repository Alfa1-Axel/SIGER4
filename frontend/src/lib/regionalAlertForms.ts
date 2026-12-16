import type { AlertLevel, StationOverview } from './api/regionalAlerts'

// Reglas de los formularios de Alertas Regionales que se comparten entre pantallas. Son ayudas para no mandar algo que la base va a
// rechazar: la validación real la hacen siempre las funciones de la base.

export interface SheetRow {
  key: string
  vehicle_id: string
  personnel_count: number
  equipment: string
  responsible_name: string
}

// Una unidad sale a la calle con al menos un efectivo y alguien responsable (mismas exigencias que ra_sheet_problem en la base).
export function sheetProblem(rows: Array<Pick<SheetRow, 'personnel_count' | 'responsible_name'>>): string | null {
  if (rows.length === 0) return 'Agregá al menos una unidad.'
  if (rows.some((row) => !(row.personnel_count > 0))) return 'Cada unidad tiene que llevar al menos un efectivo.'
  if (rows.some((row) => !row.responsible_name.trim())) return 'Cada unidad necesita un responsable.'
  return null
}

export interface StationChoice {
  level: AlertLevel
  // Receptores elegidos para esta convocatoria; si no se eligen, valen los configurados del cuartel.
  receivers?: string[]
  // Solo simulacros: todos los integrantes con acceso del cuartel.
  allMembers?: boolean
}

export type StationChoices = Record<string, StationChoice>

// Convierte la elección en lo que espera la base.
export function choicesToPayload(value: StationChoices) {
  return Object.entries(value).map(([station_id, choice]) => ({
    station_id,
    level: choice.level,
    receivers: choice.receivers && choice.receivers.length > 0 ? choice.receivers : undefined,
    all_members: choice.allMembers ? true : undefined,
  }))
}

// Cuarteles elegidos que no tendrían a quién avisar (para frenar antes de enviar; la base también lo comprueba).
export function stationsWithoutReceivers(value: StationChoices, stations: StationOverview[], drill: boolean): string[] {
  const byId = new Map(stations.map((s) => [s.id, s]))
  return Object.entries(value)
    .filter(([id, choice]) => {
      const station = byId.get(id)
      return station && station.receivers.length === 0 && !(choice.receivers && choice.receivers.length > 0) && !(drill && choice.allMembers)
    })
    .map(([id]) => byId.get(id)?.name ?? id)
}
