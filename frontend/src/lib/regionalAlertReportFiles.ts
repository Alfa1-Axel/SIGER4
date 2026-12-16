import type { AlertReport } from './api/regionalAlerts'
import { ALERT_STATUS_LABEL, eventLabel, formatDateTime, formatDuration, levelLabel, stationStateLabel } from './regionalAlerts'

const BOM = String.fromCharCode(0xfeff)

// Archivos del informe de una convocatoria. Se arman en la aplicación con los datos que devuelve la base (que ya comprobó el
// permiso y dejó constancia de la consulta o la descarga).

// Una celda que empieza con = + - @ se interpreta como fórmula en una planilla: se antepone un apóstrofo.
function cell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

function row(values: unknown[]): string {
  return values.map(cell).join(';')
}

export function reportFileName(report: AlertReport, extension: 'pdf' | 'csv'): string {
  const kind = report.alert.kind === 'simulacro' ? 'simulacro' : 'convocatoria'
  return `alertas-regionales-${kind}-${report.alert.code}.${extension}`.replace(/[^\w.-]+/g, '-')
}

export function buildReportCsv(report: AlertReport): string {
  const drill = report.alert.kind === 'simulacro'
  const lines: string[] = []
  lines.push(row([drill ? 'SIMULACRO — NO MOVILIZAR RECURSOS' : 'Convocatoria real']))
  lines.push(row(['Código', report.alert.code]))
  lines.push(row(['Estado', ALERT_STATUS_LABEL[report.alert.status]]))
  lines.push(row(['Descripción', report.alert.description]))
  lines.push(row(['Solicita', report.alert.requesting_station_name]))
  lines.push(row(['Colaboración necesaria', report.alert.collaboration_needed]))
  lines.push(row(['Punto de referencia', report.alert.reference_point]))
  lines.push(row(['Creada', formatDateTime(report.alert.created_at), report.alert.created_by_name]))
  lines.push(row(['Emitida', formatDateTime(report.alert.issued_at)]))
  lines.push(row(['Finalizada', formatDateTime(report.alert.finalized_at), report.alert.finalize_reason]))
  lines.push('')
  lines.push(
    row([
      'Cuartel',
      'Nivel',
      'Estado final',
      'Amarilla emitida',
      'Roja emitida',
      'Respuesta a la amarilla',
      'Respuesta a la roja',
      'Responsable',
      'Sin respuesta',
      'Salida',
      'Retorno',
      'Levantada',
      'Unidades',
      'Efectivos',
      'Agua (L)',
      'Avisos enviados',
      'Avisos procesados por el aparato',
      'Avisos fallidos',
    ]),
  )
  for (const station of report.stations) {
    lines.push(
      row([
        station.station_name,
        levelLabel(station.level),
        stationStateLabel(station.state, station.level),
        formatDateTime(station.yellow_at),
        formatDateTime(station.red_at),
        station.yellow_response_seconds === null ? '' : formatDuration(station.yellow_response_seconds),
        station.red_response_seconds === null ? '' : formatDuration(station.red_response_seconds),
        station.responsible_name,
        station.no_response_at ? formatDateTime(station.no_response_at) : '',
        formatDateTime(station.deployed_at),
        formatDateTime(station.returned_at),
        formatDateTime(station.lifted_at),
        station.totals.units,
        station.totals.personnel,
        Math.round(station.totals.water_liters),
        station.notices.sent,
        station.notices.processed,
        station.notices.failed,
      ]),
    )
  }
  lines.push('')
  lines.push(row(['Unidades', 'Cuartel', 'Móvil', 'Tipo', 'Efectivos', 'Agua (L)', 'Responsable de la unidad', 'Equipamiento']))
  for (const station of report.stations) {
    for (const unit of station.units) {
      lines.push(row(['', station.station_name, unit.vehicle_label, unit.vehicle_type, unit.personnel_count, unit.water_capacity_liters, unit.responsible_name, unit.equipment]))
    }
  }
  lines.push('')
  lines.push(row(['Historia', 'Fecha y hora', 'Movimiento', 'Cuartel', 'Quién', 'Detalle']))
  for (const event of report.timeline) {
    lines.push(row(['', formatDateTime(event.created_at), eventLabel(event), event.station_name, event.actor_name ?? 'Automático', event.detail]))
  }
  // Con BOM para que Excel respete los acentos.
  return `${BOM}${lines.join('\r\n')}\r\n`
}

export function downloadTextFile(fileName: string, content: string, mime: string) {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 2000)
}
