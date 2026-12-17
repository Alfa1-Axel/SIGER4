import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { AppShell } from '../components/layout/AppShell'
import { Icon } from '../components/ui/Icon'
import { ActivityBar } from '../components/ui/ActivityBar'
import { AlertFacts } from '../components/regionalAlerts/AlertFacts'
import { AlertTimeline } from '../components/regionalAlerts/AlertTimeline'
import { SheetSummary } from '../components/regionalAlerts/SheetSummary'
import { useAuth } from '../hooks/useAuth'
import { downloadReport, fetchReport } from '../lib/api/regionalAlerts'
import type { AlertReport } from '../lib/api/regionalAlerts'
import { describeSupabaseError, postgrestCode } from '../lib/api/errors'
import { ALERTS_PATH, ALERT_STATUS_LABEL, DRILL_BANNER, formatDateTime, formatDuration, levelLabel, stationStateLabel, stationTone, toneBadgeClass } from '../lib/regionalAlerts'
import { buildReportCsv, downloadTextFile, reportFileName } from '../lib/regionalAlertReportFiles'

// Informe de una convocatoria finalizada. Quien tiene permiso permanente (Coordinación, Informática) lo ve siempre; el cuartel
// lo ve si participó y la Coordinación le dio acceso temporal (24 horas, solo ver, solo descargar o ambos). Cada consulta y cada
// descarga la registra la base; si el permiso venció, la base lo rechaza aunque esta pantalla ya estuviera abierta.
function AlertaInformePageContent() {
  const { id } = useParams()
  const { profile } = useAuth()
  const [report, setReport] = useState<AlertReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [denied, setDenied] = useState(false)
  const [busy, setBusy] = useState<'pdf' | 'csv' | null>(null)
  const [downloaded, setDownloaded] = useState<'pdf' | 'csv' | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)

  useEffect(() => {
    if (!id) return
    let active = true
    setReport(null)
    fetchReport(id)
      .then((data) => active && setReport(data))
      .catch((err) => {
        if (!active) return
        if (postgrestCode(err) === '42501') setDenied(true)
        else setError(describeSupabaseError(err, 'No pudimos cargar el informe.'))
      })
    return () => {
      active = false
    }
  }, [id])

  async function download(format: 'pdf' | 'csv') {
    if (!id) return
    setBusy(format)
    setDownloaded(null)
    setDownloadError(null)
    try {
      // La base vuelve a comprobar el permiso de descarga y la registra; con sus datos se arma el archivo.
      const data = await downloadReport(id, format)
      if (format === 'csv') {
        downloadTextFile(reportFileName(data, 'csv'), buildReportCsv(data), 'text/csv')
      } else {
        const { generateRegionalAlertReport } = await import('../lib/pdf/regionalAlertReportPdf')
        const doc = await generateRegionalAlertReport(data, profile?.full_name ?? 'Usuario SIGER4')
        doc.save(reportFileName(data, 'pdf'))
      }
      setDownloaded(format)
    } catch (err) {
      setDownloadError(describeSupabaseError(err, 'No pudimos descargar el informe.'))
    } finally {
      setBusy(null)
    }
  }

  if (denied) {
    return (
      <div className="card">
        <h1 className="page-title">No tenés acceso a este informe</h1>
        <p>El informe lo ven la Coordinación Regional e Informática y Estadística. Un cuartel que participó puede pedir acceso temporal desde "Informes".</p>
        <Link to={`${ALERTS_PATH}/informes`} className="btn btn-outlined">
          Ir a Informes
        </Link>
      </div>
    )
  }
  if (error) {
    return (
      <div>
        <Link to={ALERTS_PATH} className="back-link">
          ← Alertas Regionales
        </Link>
        <p className="alert alert-danger" role="alert">
          {error}
        </p>
      </div>
    )
  }
  if (!report) return <p className="loading-state">Cargando informe…</p>

  const drill = report.alert.kind === 'simulacro'
  const totals = report.totals
  return (
    <div className="ra-page ra-report">
      <Link to={`${ALERTS_PATH}/${report.alert.id}`} className="back-link">
        ← Convocatoria {report.alert.code}
      </Link>
      {drill && (
        <div className="ra-drill-banner ra-drill-sticky" role="note">
          {DRILL_BANNER}
        </div>
      )}
      <header className="ra-detail-head">
        <div>
          <h1 className="page-title">
            Informe {drill ? 'del simulacro' : 'de la convocatoria'} {report.alert.code}
          </h1>
          <p className="page-subtitle">
            {ALERT_STATUS_LABEL[report.alert.status]} · generado {formatDateTime(report.generated_at)}
          </p>
        </div>
        <div className="ra-actions-row">
          <button type="button" className="btn btn-primary" onClick={() => download('pdf')} disabled={busy !== null} aria-busy={busy === 'pdf' || undefined}>
            <Icon name="download" size={16} /> {busy === 'pdf' ? 'Preparando…' : 'Descargar PDF'}
          </button>
          <button type="button" className="btn btn-outlined" onClick={() => download('csv')} disabled={busy !== null} aria-busy={busy === 'csv' || undefined}>
            <Icon name="download" size={16} /> {busy === 'csv' ? 'Preparando…' : 'Descargar CSV'}
          </button>
        </div>
      </header>
      {busy && <ActivityBar label={`Preparando el informe en ${busy === 'pdf' ? 'PDF' : 'CSV'}…`} />}
      {!busy && downloaded && <ActivityBar state="done" label={`El informe en ${downloaded === 'pdf' ? 'PDF' : 'CSV'} se descargó.`} />}
      {downloadError && (
        <p className="alert alert-danger" role="alert">
          {downloadError}
        </p>
      )}

      <section className="card" aria-label="Resumen">
        <dl className="ra-counters">
          <div>
            <dt>Cuarteles</dt>
            <dd>{totals.stations ?? report.stations.length}</dd>
          </div>
          <div>
            <dt>Pasaron a roja</dt>
            <dd>{totals.red_stations ?? 0}</dd>
          </div>
          <div>
            <dt>Unidades desplazadas</dt>
            <dd>{totals.moved_units ?? 0}</dd>
          </div>
          <div>
            <dt>Efectivos desplazados</dt>
            <dd>{totals.moved_personnel ?? 0}</dd>
          </div>
          <div>
            <dt>Sin respuesta</dt>
            <dd>{totals.no_response ?? 0}</dd>
          </div>
          <div>
            <dt>Contactos manuales</dt>
            <dd>{totals.contacts ?? 0}</dd>
          </div>
        </dl>
        <AlertFacts
          description={report.alert.description}
          collaboration={report.alert.collaboration_needed}
          requestingStation={report.alert.requesting_station_name}
          referencePoint={report.alert.reference_point}
          locationUrl={report.alert.location_url}
          latitude={report.alert.latitude}
          longitude={report.alert.longitude}
          instructions={report.alert.general_instructions}
        />
        <p className="ra-muted">
          Creada por {report.alert.created_by_name} el {formatDateTime(report.alert.created_at)}
          {report.alert.finalized_at ? ` · finalizada ${formatDateTime(report.alert.finalized_at)}` : ''}
          {report.alert.finalize_reason ? ` · ${report.alert.finalize_reason}` : ''}
        </p>
      </section>

      <section aria-label="Cuarteles">
        <h2 className="ra-section-title">Cuarteles</h2>
        <div className="ra-station-grid">
          {report.stations.map((station) => (
            <article key={station.id} className={`card ra-station-card ra-level-${station.level}`}>
              <header className="ra-station-head">
                <h3>{station.station_name}</h3>
                <div className="ra-station-badges">
                  <span className={station.level === 'roja' ? 'badge badge-danger' : 'badge badge-warning'}>{levelLabel(station.level)}</span>
                  <span className={toneBadgeClass[stationTone(station.state, station.level)]}>{stationStateLabel(station.state, station.level)}</span>
                </div>
              </header>
              <ul className="ra-facts-list">
                <li>Responsable: {station.responsible_name ?? 'nadie confirmó'}</li>
                <li>Respuesta a la amarilla: {station.yellow_response_seconds === null ? '—' : formatDuration(station.yellow_response_seconds)}</li>
                <li>Respuesta a la roja: {station.red_response_seconds === null ? '—' : formatDuration(station.red_response_seconds)}</li>
                {station.no_response_at && <li>Sin respuesta a los 5 minutos: {formatDateTime(station.no_response_at)}</li>}
                <li>Salida: {formatDateTime(station.deployed_at)}</li>
                <li>
                  Retorno: {formatDateTime(station.returned_at)}
                  {station.returned_by_name ? ` (${station.returned_by_name})` : ''}
                </li>
                <li>
                  Avisos: {station.notices.sent} enviados · {station.notices.processed} procesados por el aparato · {station.notices.failed} fallidos
                </li>
              </ul>
              <SheetSummary station={station} />
              {station.contacts.length > 0 && (
                <ul className="ra-contacts">
                  {station.contacts.map((contact) => (
                    <li key={contact.id ?? contact.created_at}>
                      {formatDateTime(contact.created_at)} · {contact.channel}: {contact.outcome.replace('_', ' ')}
                      {contact.contact_person ? ` (${contact.contact_person})` : ''}
                      {contact.delegated_to ? ` → ${contact.delegated_to}` : ''}
                      {contact.notes ? ` · ${contact.notes}` : ''} — {contact.registered_by_name}
                    </li>
                  ))}
                </ul>
              )}
            </article>
          ))}
        </div>
        <p className="ra-muted">
          "Enviados" son los avisos que aceptó el servicio de notificaciones; "procesados", los que el aparato avisó haber recibido. Ninguno equivale a que la persona lo haya leído: eso lo da la confirmación.
        </p>
      </section>

      <section className="card" aria-label="Línea de tiempo">
        <h2 className="ra-section-title">Línea de tiempo</h2>
        <AlertTimeline events={report.timeline} newestFirst={false} />
      </section>
    </div>
  )
}

// Todas las pantallas del módulo comparten el encabezado y el menú de la aplicación.
export default function AlertaInformePage() {
  return (
    <AppShell title="Alertas Regionales">
      <AlertaInformePageContent />
    </AppShell>
  )
}
