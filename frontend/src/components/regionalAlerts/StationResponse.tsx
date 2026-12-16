import { useRef, useState } from 'react'
import { SheetForm } from './SheetForm'
import type { SheetFormHandle } from './SheetForm'
import { SheetSummary } from './SheetSummary'
import { AlertFacts } from './AlertFacts'
import { useConfirm } from '../../hooks/useConfirm'
import { acknowledgeAlert, confirmReturn, markMoving, submitSheet } from '../../lib/api/regionalAlerts'
import type { AlertData, AlertStation } from '../../lib/api/regionalAlerts'
import { describeSupabaseError } from '../../lib/api/errors'
import { formatTime, levelLabel, stationStateLabel, stationTone, toneBadgeClass } from '../../lib/regionalAlerts'
import { playDoneTone, stopAlertSound, unlockAlertAudio } from '../../lib/alertSound'
import { sheetProblem } from '../../lib/regionalAlertForms'

// Problema detectado en la pantalla antes de llamar a la base (ya viene en palabras de todos los días).
class Problem extends Error {}

interface StationResponseProps {
  alert: AlertData
  station: AlertStation
  onChanged: () => void
}

// Lo que ve y hace quien recibe el aviso de su cuartel: confirmar, completar la ficha, salir y confirmar el retorno.
// Cada paso lo valida la base (estado, receptor del cuartel, ficha completa); acá solo se guía y se evitan pasos en falso.
export function StationResponse({ alert, station, onChanged }: StationResponseProps) {
  const confirm = useConfirm()
  const handle = useRef<SheetFormHandle | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [returnNote, setReturnNote] = useState('')

  const red = station.level === 'roja'
  const drill = alert.kind === 'simulacro'
  const terminated = station.state === 'retorno' || (station.state === 'levantada') || (station.lifted_at !== null && station.state !== 'desplazandose')
  const moving = station.state === 'desplazandose'
  const needsAck = !terminated && !moving && (station.state === 'pendiente' || station.state === 'sin_respuesta')
  const sheetSent = station.sheet_status === 'enviada'
  const editing = !terminated && !moving && !needsAck && !sheetSent && (station.state === 'preparando' || station.state === 'roja_recibida' || station.state === 'recibida')

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label)
    setError(null)
    try {
      unlockAlertAudio()
      await action()
    } catch (err) {
      setError(err instanceof Problem ? err.message : describeSupabaseError(err))
    } finally {
      setBusy(null)
    }
  }

  const acknowledge = () =>
    run('ack', async () => {
      await acknowledgeAlert(station.id)
      stopAlertSound()
      playDoneTone()
      onChanged()
    })

  const send = () =>
    run('send', async () => {
      const rows = handle.current?.rows ?? []
      const problem = sheetProblem(rows)
      if (problem) throw new Problem(problem)
      const ok = await confirm({
        title: '¿Enviar la ficha de recursos?',
        message: 'Una vez enviada queda bloqueada. Si necesitás corregirla, la Coordinación puede reabrirla.',
        confirmLabel: 'Enviar ficha',
      })
      if (!ok) return
      const version = await handle.current?.flush()
      if (version === null || version === undefined) return
      await submitSheet(station.id, version)
      playDoneTone()
      onChanged()
    })

  const depart = () =>
    run('move', async () => {
      const rows = handle.current?.rows
      if (rows) {
        const problem = sheetProblem(rows)
        if (problem) throw new Problem(problem)
      }
      const ok = await confirm({
        title: '¿Confirmar la salida?',
        message: 'Se registra la salida con los recursos de la ficha y la unidad pasa a "Unidad desplazándose".',
        confirmLabel: 'Confirmar salida',
      })
      if (!ok) return
      const version = handle.current ? await handle.current.flush() : station.sheet_version
      if (version === null || version === undefined) return
      await markMoving(station.id, version)
      playDoneTone()
      onChanged()
    })

  const returned = () =>
    run('return', async () => {
      const ok = await confirm({ title: '¿Confirmar el retorno a la jurisdicción?', message: 'Queda registrado con tu nombre y la hora del servidor.', confirmLabel: 'Confirmar retorno' })
      if (!ok) return
      await confirmReturn(station.id, returnNote)
      stopAlertSound()
      playDoneTone()
      onChanged()
    })

  const liftedMoving = moving && station.lifted_at !== null

  return (
    <section className={`card ra-station-card ra-level-${station.level}`} aria-label={`Respuesta de ${station.station_name}`}>
      {drill && (
        <div className="ra-drill-banner" role="note">
          SIMULACRO — NO MOVILIZAR RECURSOS
        </div>
      )}
      <header className="ra-station-head">
        <h2>{station.station_name}</h2>
        <span className={toneBadgeClass[stationTone(station.state, station.level)]}>
          {levelLabel(station.level)} · {stationStateLabel(station.state, station.level)}
        </span>
      </header>

      {station.responsible_name && (
        <p className="ra-muted">
          Responsable de la respuesta: <strong>{station.responsible_name}</strong>
          {station.responsible_at ? ` (confirmó a las ${formatTime(station.responsible_at)})` : ''}
        </p>
      )}

      {red && (
        <AlertFacts
          description={alert.description}
          collaboration={alert.collaboration_needed}
          requestingStation={alert.requesting_station_name}
          referencePoint={station.red_reference_point ?? alert.reference_point}
          locationUrl={station.red_location_url ?? alert.location_url}
          latitude={station.red_latitude ?? alert.latitude}
          longitude={station.red_longitude ?? alert.longitude}
          instructions={alert.general_instructions}
          redInstructions={station.red_instructions}
        />
      )}
      {!red && (
        <AlertFacts
          description={alert.description}
          collaboration={alert.collaboration_needed}
          requestingStation={alert.requesting_station_name}
          referencePoint={alert.reference_point}
          locationUrl={alert.location_url}
          latitude={alert.latitude}
          longitude={alert.longitude}
          instructions={alert.general_instructions}
        />
      )}

      {liftedMoving && (
        <p className="alert alert-warning" role="status">
          Convocatoria levantada. Confirme retorno a su jurisdicción.
        </p>
      )}

      {needsAck && (
        <div className="ra-step">
          <p>{red ? 'Confirmá la recepción de la alerta roja. Confirmar corta las repeticiones del aviso.' : 'Confirmá la recepción para empezar a preparar recursos. Confirmar corta las repeticiones del aviso.'}</p>
          <button type="button" className="btn btn-primary btn-lg ra-big" onClick={acknowledge} disabled={busy !== null}>
            {busy === 'ack' ? 'Confirmando…' : red ? 'Confirmar recepción de la alerta roja' : 'Recibir y preparar recursos'}
          </button>
        </div>
      )}

      {editing && (
        <div className="ra-step">
          <h3>{red ? (station.direct_red ? 'Ficha rápida de recursos (obligatoria para salir)' : 'Recursos con que salís') : 'Preparando respuesta: ficha de recursos'}</h3>
          <SheetForm station={station} mode="receptor" handleRef={handle} onSaved={onChanged} />
          {red ? (
            <button type="button" className="btn btn-primary btn-lg ra-big" onClick={depart} disabled={busy !== null}>
              {busy === 'move' ? 'Registrando salida…' : 'Confirmar salida y marcar unidad desplazándose'}
            </button>
          ) : (
            <button type="button" className="btn btn-primary btn-lg ra-big" onClick={send} disabled={busy !== null}>
              {busy === 'send' ? 'Enviando…' : 'Enviar ficha de recursos'}
            </button>
          )}
        </div>
      )}

      {!needsAck && !editing && !moving && sheetSent && !terminated && (
        <div className="ra-step">
          <h3>{red ? 'Resumen de recursos' : 'Ficha enviada'}</h3>
          <SheetSummary station={station} />
          {red && station.state === 'roja_recibida' && (
            <button type="button" className="btn btn-primary btn-lg ra-big" onClick={depart} disabled={busy !== null}>
              {busy === 'move' ? 'Registrando salida…' : 'Unidad desplazándose'}
            </button>
          )}
          {!red && <p className="ra-muted">La ficha está bloqueada. Si necesitás corregirla, pedile a la Coordinación que la reabra.</p>}
        </div>
      )}

      {moving && (
        <div className="ra-step">
          <h3>Unidad desplazándose</h3>
          <SheetSummary station={station} />
          <div className="field">
            <label htmlFor="ra-return-note">Observación del retorno (opcional)</label>
            <textarea id="ra-return-note" rows={2} maxLength={500} value={returnNote} onChange={(event) => setReturnNote(event.target.value)} disabled={busy !== null} />
          </div>
          <button type="button" className="btn btn-primary btn-lg ra-big" onClick={returned} disabled={busy !== null}>
            {busy === 'return' ? 'Registrando…' : 'Retornó a su jurisdicción'}
          </button>
        </div>
      )}

      {terminated && (
        <div className="ra-step">
          <p className={station.state === 'retorno' ? 'alert alert-success' : 'alert alert-info'} role="status">
            {station.state === 'retorno'
              ? `Retorno confirmado${station.returned_at ? ` a las ${formatTime(station.returned_at)}` : ''}${station.returned_by_name ? ` por ${station.returned_by_name}` : ''}.`
              : `La alerta de este cuartel fue levantada${station.lifted_at ? ` a las ${formatTime(station.lifted_at)}` : ''}.`}
          </p>
          {station.units.length > 0 && <SheetSummary station={station} />}
        </div>
      )}

      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
