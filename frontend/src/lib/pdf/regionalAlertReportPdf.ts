import { ReportBuilder } from './reportBuilder'
import type { AlertReport } from '../api/regionalAlerts'
import { ALERT_STATUS_LABEL, eventLabel, formatDateTime, formatDuration, formatLiters, levelLabel, stationStateLabel } from '../regionalAlerts'

// Informe de una convocatoria de Alertas Regionales en PDF: datos, resumen, detalle por cuartel, recursos y línea de tiempo.
// Se carga recién cuando alguien descarga el informe (jsPDF pesa y no se necesita antes).
export async function generateRegionalAlertReport(report: AlertReport, generatedByLabel: string) {
  const drill = report.alert.kind === 'simulacro'
  const totals = report.totals
  const builder = await new ReportBuilder({
    title: drill ? `Informe de simulacro ${report.alert.code}` : `Informe de convocatoria ${report.alert.code}`,
    subtitle: drill ? 'SIMULACRO — NO MOVILIZAR RECURSOS' : 'Alerta y movilización regional',
    scopeLabel: 'Regional',
    periodLabel: `${formatDateTime(report.alert.issued_at ?? report.alert.created_at)} a ${formatDateTime(report.alert.finalized_at)}`,
    generatedByLabel,
    generatedAt: new Date(),
  }).init()

  builder.addKpiRow([
    { label: 'Cuarteles convocados', value: String(totals.stations ?? report.stations.length) },
    { label: 'Pasaron a roja', value: String(totals.red_stations ?? 0) },
    { label: 'Unidades desplazadas', value: String(totals.moved_units ?? 0) },
    { label: 'Efectivos desplazados', value: String(totals.moved_personnel ?? 0) },
    { label: 'Sin respuesta (5 min)', value: String(totals.no_response ?? 0) },
  ])

  builder.addExecutiveSummary([
    `Estado final: ${ALERT_STATUS_LABEL[report.alert.status]}. Creada por ${report.alert.created_by_name} el ${formatDateTime(report.alert.created_at)}.`,
    `Qué ocurrió: ${report.alert.description}`,
    ...(report.alert.requesting_station_name ? [`Solicitó la colaboración: ${report.alert.requesting_station_name}.`] : []),
    ...(report.alert.collaboration_needed ? [`Colaboración necesaria: ${report.alert.collaboration_needed}`] : []),
    `Recursos ofrecidos en las fichas: ${totals.offered_units ?? 0} unidades, ${totals.offered_personnel ?? 0} efectivos, ${Math.round(totals.offered_water_liters ?? 0).toLocaleString('es-AR')} L de agua.`,
    `Recursos desplazados: ${totals.moved_units ?? 0} unidades, ${totals.moved_personnel ?? 0} efectivos, ${Math.round(totals.moved_water_liters ?? 0).toLocaleString('es-AR')} L de agua.`,
    ...(report.alert.finalize_reason ? [`Motivo de cierre: ${report.alert.finalize_reason}`] : []),
  ])

  builder.addTable(
    ['Cuartel', 'Nivel', 'Estado final', 'Responsable', 'Resp. amarilla', 'Resp. roja', 'Salida', 'Retorno', 'Avisos (enviados / procesados / fallidos)'],
    report.stations.map((station) => [
      station.station_name,
      levelLabel(station.level),
      stationStateLabel(station.state, station.level) + (station.no_response_at ? ' (sin respuesta a los 5 min)' : ''),
      station.responsible_name ?? '—',
      station.yellow_response_seconds === null ? '—' : formatDuration(station.yellow_response_seconds),
      station.red_response_seconds === null ? '—' : formatDuration(station.red_response_seconds),
      formatDateTime(station.deployed_at),
      formatDateTime(station.returned_at),
      `${station.notices.sent} / ${station.notices.processed} / ${station.notices.failed}`,
    ]),
    'Detalle por cuartel',
  )
  builder.addNote('Avisos: "enviados" son los que aceptó el servicio de notificaciones; "procesados" los que el aparato avisó haber recibido. Ninguno de los dos equivale a que la persona lo haya leído: eso lo da la confirmación.')

  const unitRows = report.stations.flatMap((station) =>
    station.units.map((unit) => [
      station.station_name,
      unit.vehicle_label,
      unit.vehicle_type ?? '—',
      String(unit.personnel_count),
      formatLiters(unit.water_capacity_liters),
      unit.responsible_name || '—',
      unit.equipment ?? '—',
    ]),
  )
  builder.addTable(['Cuartel', 'Móvil', 'Tipo', 'Efectivos', 'Agua', 'Responsable de la unidad', 'Equipamiento'], unitRows, 'Recursos declarados', [48, 28, 30, 20, 24, 50, 'auto'])

  const contactRows = report.stations.flatMap((station) =>
    station.contacts.map((contact) => [
      station.station_name,
      formatDateTime(contact.created_at),
      contact.channel,
      contact.outcome.replace('_', ' '),
      [contact.contact_person, contact.delegated_to ? `delegó en ${contact.delegated_to}` : null, contact.notes].filter(Boolean).join(' · ') || '—',
      contact.registered_by_name,
    ]),
  )
  if (contactRows.length > 0) builder.addTable(['Cuartel', 'Fecha y hora', 'Medio', 'Resultado', 'Detalle', 'Registró'], contactRows, 'Contactos manuales')

  builder.addTable(
    ['Fecha y hora', 'Movimiento', 'Cuartel', 'Quién', 'Detalle'],
    report.timeline.map((event) => [formatDateTime(event.created_at), eventLabel(event), event.station_name ?? '—', event.actor_name ?? 'Automático', event.detail ?? '']),
    'Línea de tiempo',
    [38, 62, 48, 44, 'auto'],
  )
  return builder.finalize()
}
