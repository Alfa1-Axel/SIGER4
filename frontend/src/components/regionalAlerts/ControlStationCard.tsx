import { useState } from 'react'
import { Icon } from '../ui/Icon'
import { SheetSummary } from './SheetSummary'
import { SheetForm } from './SheetForm'
import { AlertModal } from './AlertModal'
import { ContactModal } from './ContactModal'
import { ReasonModal } from './ReasonModal'
import { ReceiverPickerModal } from './ReceiverPickerModal'
import { liftAlert, reopenSheet, removeAlertStation, setAlertReceivers } from '../../lib/api/regionalAlerts'
import type { AlertData, AlertStation } from '../../lib/api/regionalAlerts'
import { useConfirm } from '../../hooks/useConfirm'
import { describeSupabaseError } from '../../lib/api/errors'
import { buildTel, buildWhatsAppUrl } from '../../lib/contact'
import { NO_RESPONSE_SECONDS, formatElapsed, formatTime, levelLabel, stationStateLabel, stationTone, toneBadgeClass, whatsappNoResponseMessage } from '../../lib/regionalAlerts'

interface ControlStationCardProps {
  alert: AlertData
  station: AlertStation
  now: number
  onChanged: (notice?: string) => void
  onEscalate: (stationId: string) => void
}

const CHANNEL_LABEL: Record<string, string> = { llamada: 'Llamada', whatsapp: 'WhatsApp', otro: 'Otro medio' }
const OUTCOME_LABEL: Record<string, string> = { respondido: 'Respondió', sin_respuesta: 'No respondió', delegado: 'Delegó', otro: 'Otro resultado' }

// Un cuartel convocado, visto desde la consola de la Coordinación: estado, tiempos, quién respondió, recursos, contacto manual y
// las acciones que la base permite en ese estado. Toda acción pasa por una función de la base que vuelve a comprobar permisos.
export function ControlStationCard({ alert, station, now, onChanged, onEscalate }: ControlStationCardProps) {
  const confirm = useConfirm()
  const [modal, setModal] = useState<'contacto' | 'receptores' | 'ficha' | 'reabrir' | 'levantar' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const drill = alert.kind === 'simulacro'
  const draft = alert.status === 'borrador'
  const closed = alert.status === 'finalizada' || alert.status === 'archivada'
  const ended = closed || station.state === 'retorno' || (station.lifted_at !== null && station.state !== 'desplazandose')
  const moving = station.state === 'desplazandose'
  const noResponse = station.state === 'sin_respuesta'
  const waiting = station.state === 'pendiente' || noResponse
  const elapsedSeconds = Math.max(0, Math.floor((now - new Date(station.level_since).getTime()) / 1000))
  const overdue = waiting && elapsedSeconds >= NO_RESPONSE_SECONDS
  const canEscalate = !draft && !ended && station.level === 'amarilla' && station.state !== 'levantada'
  const canLift = !draft && !ended
  // Igual que la base: la ficha se edita mientras la alerta del cuartel siga viva (no levantada ni con retorno confirmado).
  const canEditSheet = !draft && !closed && station.lifted_at === null && station.state !== 'levantada' && station.state !== 'retorno'

  const phone = station.station_phone
  const whatsapp = station.station_whatsapp ?? station.station_phone
  const waMessage = whatsappNoResponseMessage({ code: alert.code, stationName: station.station_name, level: station.level, drill })

  async function liftStation() {
    setBusy(true)
    setError(null)
    try {
      await liftAlert(alert.id, 'cuartel', station.id)
      setModal(null)
      onChanged(`Se levantó la alerta de ${station.station_name}.`)
    } catch (err) {
      setError(describeSupabaseError(err))
    } finally {
      setBusy(false)
    }
  }

  async function removeFromDraft() {
    const ok = await confirm({ title: `¿Quitar ${station.station_name} del borrador?`, confirmLabel: 'Quitar cuartel', tone: 'danger' })
    if (!ok) return
    setBusy(true)
    setError(null)
    try {
      await removeAlertStation(station.id)
      onChanged(`Se quitó ${station.station_name} del borrador.`)
    } catch (err) {
      setError(describeSupabaseError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className={`card ra-station-card ra-level-${station.level}${noResponse ? ' ra-noresponse' : ''}`} aria-label={`${station.station_name}: ${levelLabel(station.level)}, ${stationStateLabel(station.state, station.level)}`}>
      <header className="ra-station-head">
        <h3>{station.station_name}</h3>
        <div className="ra-station-badges">
          <span className={station.level === 'roja' ? 'badge badge-danger' : 'badge badge-warning'}>{levelLabel(station.level)}</span>
          <span className={toneBadgeClass[stationTone(station.state, station.level)]}>{stationStateLabel(station.state, station.level)}</span>
          {station.lifted_at && <span className="badge badge-neutral">Levantada {formatTime(station.lifted_at)}</span>}
        </div>
      </header>

      <p className="ra-station-times">
        {waiting ? (
          <>
            <Icon name="calendar" size={14} /> Sin confirmar hace <strong className={overdue ? 'ra-overdue' : undefined}>{formatElapsed(station.level_since, now)}</strong>
            {overdue ? ' (superó los 5 minutos)' : ''}
          </>
        ) : (
          <>
            {levelLabel(station.level)} desde las {formatTime(station.level_since)}
            {station.responsible_at ? ` · confirmada a las ${formatTime(station.responsible_at)}` : ''}
          </>
        )}
      </p>

      {station.responsible_name ? (
        <p>
          Responsable: <strong>{station.responsible_name}</strong>
        </p>
      ) : (
        <p className="ra-muted">Nadie confirmó todavía.</p>
      )}

      {station.direct_red && <p className="ra-muted">Alerta roja directa (sin amarilla previa).</p>}
      {moving && (
        <p>
          <Icon name="truck" size={14} /> Unidad desplazándose desde las {formatTime(station.deployed_at)}
          {station.lifted_at ? ' · convocatoria levantada: falta confirmar el retorno.' : ''}
        </p>
      )}
      {station.state === 'retorno' && (
        <p>
          Retorno confirmado a las {formatTime(station.returned_at)}
          {station.returned_by_name ? ` por ${station.returned_by_name}` : ''}
          {station.return_note ? ` · ${station.return_note}` : ''}
        </p>
      )}

      <div className="ra-receivers">
        <h4>Receptores</h4>
        {station.receivers.length === 0 ? (
          <p className="ra-muted">Sin receptores.</p>
        ) : (
          <ul>
            {station.receivers.map((receiver) => {
              const tel = receiver.phone ? buildTel(receiver.phone) : null
              return (
                <li key={receiver.id}>
                  <span>
                    {receiver.name}
                    {receiver.outside_station ? ' (de otro cuartel)' : ''}
                    {receiver.first_seen_at ? ` · abrió el aviso a las ${formatTime(receiver.first_seen_at)}` : ' · todavía no abrió el aviso'}
                  </span>
                  {tel && (
                    <a className="btn btn-ghost btn-sm" href={tel} aria-label={`Llamar a ${receiver.name}`}>
                      <Icon name="phone" size={14} />
                    </a>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {noResponse && (
        <div className="alert alert-danger ra-noresponse-box" role="alert">
          <div className="alert-content">
            <strong>Sin respuesta a los 5 minutos.</strong>
            <p style={{ margin: '4px 0' }}>
              {station.pending_contact_since
                ? 'Falta registrar el contacto manual con el cuartel. Mientras tanto los avisos siguen saliendo.'
                : 'El contacto manual ya está registrado. Los avisos siguen saliendo hasta que alguien confirme.'}
            </p>
            <div className="ra-actions-row">
              {phone && buildTel(phone) && (
                <a className="btn btn-outlined btn-sm" href={buildTel(phone) as string}>
                  <Icon name="phone" size={14} /> Llamar al cuartel
                </a>
              )}
              {whatsapp && buildWhatsAppUrl(whatsapp, waMessage) && (
                <a className="btn btn-outlined btn-sm" href={buildWhatsAppUrl(whatsapp, waMessage) as string} target="_blank" rel="noopener noreferrer">
                  <Icon name="whatsapp" size={14} /> WhatsApp
                </a>
              )}
              {!phone && !whatsapp && <span>El cuartel no tiene teléfono cargado: llamá a un receptor.</span>}
            </div>
          </div>
        </div>
      )}
      {(noResponse || station.contacts.length > 0) && !draft && (
        <div className="ra-contacts">
          {station.contacts.length > 0 && (
            <ul>
              {station.contacts.map((contact) => (
                <li key={contact.id}>
                  {formatTime(contact.created_at)} · {CHANNEL_LABEL[contact.channel] ?? contact.channel}: {OUTCOME_LABEL[contact.outcome] ?? contact.outcome}
                  {contact.contact_person ? ` (${contact.contact_person})` : ''}
                  {contact.delegated_to ? ` → ${contact.delegated_to}` : ''}
                  {contact.notes ? ` · ${contact.notes}` : ''} — {contact.registered_by_name}
                </li>
              ))}
            </ul>
          )}
          {noResponse && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setModal('contacto')}>
              Registrar contacto
            </button>
          )}
        </div>
      )}

      <div className="ra-sheet-block">
        <h4>Recursos {station.sheet_status === 'enviada' ? '(ficha enviada)' : station.sheet_status === 'borrador' ? '(ficha en borrador)' : station.sheet_status === 'reabierta' ? '(ficha reabierta)' : ''}</h4>
        {station.sheet_submitted_at && (
          <p className="ra-muted">
            Enviada a las {formatTime(station.sheet_submitted_at)}
            {station.sheet_submitted_by_name ? ` por ${station.sheet_submitted_by_name}` : ''}
          </p>
        )}
        <SheetSummary station={station} />
      </div>

      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}

      <div className="ra-actions-row">
        {canEscalate && (
          <button type="button" className="btn btn-danger btn-sm" onClick={() => onEscalate(station.id)} disabled={busy}>
            Pasar a roja
          </button>
        )}
        {canEditSheet && (
          <button type="button" className="btn btn-outlined btn-sm" onClick={() => setModal('ficha')} disabled={busy}>
            <Icon name="edit" size={14} /> Editar ficha
          </button>
        )}
        {!draft && !ended && !moving && station.sheet_status === 'enviada' && (
          <button type="button" className="btn btn-outlined btn-sm" onClick={() => setModal('reabrir')} disabled={busy}>
            Reabrir ficha
          </button>
        )}
        {!ended && (
          <button type="button" className="btn btn-outlined btn-sm" onClick={() => setModal('receptores')} disabled={busy}>
            <Icon name="users" size={14} /> Receptores
          </button>
        )}
        {canLift && (
          <button type="button" className="btn btn-outlined btn-sm" onClick={() => setModal('levantar')} disabled={busy}>
            Levantar este cuartel
          </button>
        )}
        {draft && (
          <button type="button" className="btn btn-danger-outline btn-sm" onClick={removeFromDraft} disabled={busy}>
            <Icon name="trash" size={14} /> Quitar del borrador
          </button>
        )}
      </div>

      {modal === 'contacto' && (
        <ContactModal
          station={station}
          onClose={() => setModal(null)}
          onDone={() => {
            setModal(null)
            onChanged('Contacto registrado.')
          }}
        />
      )}
      {modal === 'receptores' && (
        <ReceiverPickerModal
          stationId={station.station_id ?? ''}
          stationName={station.station_name}
          initial={station.receivers.map((receiver) => receiver.profile_id).filter((id): id is string => Boolean(id))}
          confirmLabel="Guardar receptores"
          title={`Receptores de ${station.station_name} en esta convocatoria`}
          onClose={() => setModal(null)}
          onConfirm={async (ids) => {
            await setAlertReceivers(station.id, ids)
            setModal(null)
            onChanged('Receptores actualizados. Las personas nuevas reciben el aviso de inmediato.')
          }}
        />
      )}
      {modal === 'ficha' && (
        <AlertModal title={`Ficha de ${station.station_name}`} onClose={() => setModal(null)} wide>
          <p className="modal-body" style={{ marginTop: 0 }}>
            Los cambios quedan registrados (antes y después) con tu nombre y avisan al cuartel.
          </p>
          <SheetForm station={station} mode="coordinacion" onSaved={() => onChanged('Ficha guardada. El cuartel recibió el aviso.')} />
        </AlertModal>
      )}
      {modal === 'reabrir' && (
        <ReasonModal
          title={`Reabrir la ficha de ${station.station_name}`}
          description="El cuartel recibe un aviso y puede corregir su ficha. Vas a ver la nueva versión cuando la vuelva a enviar."
          confirmLabel="Reabrir ficha"
          reasonLabel="Motivo (opcional)"
          onClose={() => setModal(null)}
          onConfirm={async (reason) => {
            await reopenSheet(station.id, reason)
            setModal(null)
            onChanged('Ficha reabierta. El cuartel recibió el aviso.')
          }}
        />
      )}
      {modal === 'levantar' && (
        <AlertModal title={`Levantar la alerta de ${station.station_name}`} onClose={() => setModal(null)} locked={busy}>
          <p className="modal-body" style={{ marginTop: 0 }}>
            {moving
              ? 'La unidad está desplazándose: el cuartel recibe "Convocatoria levantada. Confirme retorno a su jurisdicción." y tiene que confirmar el retorno.'
              : 'El cuartel recibe un aviso de levantamiento y los avisos de esta alerta dejan de repetirse.'}
          </p>
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          <div className="modal-actions">
            <button type="button" className="btn btn-outlined" onClick={() => setModal(null)} disabled={busy}>
              Cancelar
            </button>
            <button type="button" className="btn btn-danger" onClick={liftStation} disabled={busy}>
              {busy ? 'Levantando…' : 'Levantar alerta de este cuartel'}
            </button>
          </div>
        </AlertModal>
      )}
    </article>
  )
}
