import { AppShell } from '../components/layout/AppShell'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AccessDenied } from '../components/ui/AccessDenied'
import { FormSheet } from '../components/ui/FormSheet'
import { LocationFields } from '../components/regionalAlerts/LocationFields'
import { StationSelector } from '../components/regionalAlerts/StationSelector'
import { choicesToPayload, stationsWithoutReceivers } from '../lib/regionalAlertForms'
import type { StationChoices } from '../lib/regionalAlertForms'
import { useAuth } from '../hooks/useAuth'
import { useCloseRoute } from '../hooks/useCloseRoute'
import { useConfirm } from '../hooks/useConfirm'
import { useRegionalAlerts } from '../hooks/useRegionalAlerts'
import { createAlert, fetchStationsOverview } from '../lib/api/regionalAlerts'
import type { CreateAlertInput, StationOverview } from '../lib/api/regionalAlerts'
import { describeSupabaseError } from '../lib/api/errors'
import { parseLocationLink } from '../lib/locationLink'
import { localDraftKey, readLocalDraft, removeLocalDraft, writeLocalDraft } from '../lib/localDrafts'
import { ALERTS_PATH, DRILL_BANNER } from '../lib/regionalAlerts'

interface FormState {
  requesting: string // id de cuartel, '' (sin elegir) o '__otro'
  requestingOther: string
  description: string
  collaboration: string
  // "Referencia o indicaciones": texto libre.
  reference: string
  // Enlace de ubicación: lo único que se pide para ubicar el lugar (sin latitud ni longitud).
  url: string
  instructions: string
  choices: StationChoices
}

const EMPTY: FormState = { requesting: '', requestingOther: '', description: '', collaboration: '', reference: '', url: '', instructions: '', choices: {} }

// Convocatorias guardadas por la versión anterior del formulario traían además latitud y longitud: se descartan al recuperarlas.
function restore(saved: Partial<FormState> & { lat?: string; lng?: string }): FormState {
  const { lat: _lat, lng: _lng, ...rest } = saved
  void _lat
  void _lng
  return { ...EMPTY, ...rest }
}

const FORM_ID = 'ra-new-form'

function AlertaNuevaPageContent() {
  const { profile } = useAuth()
  const { access, loaded } = useRegionalAlerts()
  const navigate = useNavigate()
  const closeSheet = useCloseRoute(ALERTS_PATH)
  const confirm = useConfirm()
  const [params] = useSearchParams()
  const wantsDrill = params.get('tipo') === 'simulacro'
  const canDrill = access.is_informatica || access.is_coordinator
  const drill = wantsDrill && canDrill
  const [stations, setStations] = useState<StationOverview[] | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY)
  const [restored, setRestored] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const readyRef = useRef(false)
  const firstRun = useRef(true)

  const key = profile ? localDraftKey(profile.id, 'regional_alert_new', drill ? 'simulacro' : 'real') : null

  useEffect(() => {
    let active = true
    fetchStationsOverview()
      .then((rows) => active && setStations(rows))
      .catch((err) => active && setError(describeSupabaseError(err, 'No pudimos cargar los cuarteles.')))
    return () => {
      active = false
    }
  }, [])

  // Copia en esta pestaña de lo que se está cargando (sobrevive a una recarga, a un corte de red o a que el sistema cierre la
  // aplicación en segundo plano); se borra al crear.
  useEffect(() => {
    if (!key) return
    const local = readLocalDraft(key)
    if (local && !local.synced && local.payload) {
      setForm(restore(local.payload as Partial<FormState>))
      setRestored(true)
    }
    readyRef.current = true
  }, [key])

  useEffect(() => {
    // La primera pasada es la de la carga inicial (todavía sin restaurar lo guardado): no se toca la copia.
    if (!readyRef.current) return
    if (firstRun.current) {
      firstRun.current = false
      return
    }
    if (!key) return
    if (JSON.stringify(form) === JSON.stringify(EMPTY)) {
      removeLocalDraft(key)
      return
    }
    writeLocalDraft(key, { savedAt: new Date().toISOString(), payload: form, synced: false })
  }, [form, key])

  const patch = (next: Partial<FormState>) => setForm((prev) => ({ ...prev, ...next }))
  const problems = useMemo(() => (stations ? stationsWithoutReceivers(form.choices, stations, drill) : []), [form.choices, stations, drill])
  const chosen = Object.keys(form.choices).length
  const dirty = JSON.stringify(form) !== JSON.stringify(EMPTY)
  const link = useMemo(() => parseLocationLink(form.url), [form.url])
  const linkError = link && !link.ok ? link.reason : null

  if (loaded && !access.can_control) {
    return <AccessDenied title="Nueva convocatoria" message="Solo la Coordinación Regional, sus delegados y Informática y Estadística pueden crear convocatorias." backTo={ALERTS_PATH} backLabel="Volver a Alertas Regionales" />
  }

  function buildPayload(): CreateAlertInput | null {
    const requestingStation = stations?.find((s) => s.id === form.requesting)
    const requestingName = form.requesting === '__otro' ? form.requestingOther.trim() : requestingStation?.name ?? ''
    if (!requestingName) {
      setError('Indicá qué cuartel (o quién) solicita la colaboración.')
      return null
    }
    if (form.description.trim().length < 3) {
      setError('Describí la emergencia o el motivo de la convocatoria.')
      return null
    }
    if (chosen === 0) {
      setError('Elegí al menos un cuartel.')
      return null
    }
    if (problems.length > 0) {
      setError(`Sin receptores: ${problems.join(', ')}. Elegí al menos uno para cada cuartel.`)
      return null
    }
    if (linkError) {
      setError(linkError)
      return null
    }
    const location = link && link.ok ? link.value : null
    return {
      kind: drill ? 'simulacro' : 'real',
      description: form.description.trim(),
      requesting_station_id: form.requesting && form.requesting !== '__otro' ? form.requesting : null,
      requesting_station_name: requestingName,
      collaboration_needed: form.collaboration.trim() || undefined,
      reference_point: form.reference.trim() || undefined,
      // Si el enlace trae coordenadas inequívocas se guardan por dentro; la persona nunca las carga.
      latitude: location?.latitude ?? null,
      longitude: location?.longitude ?? null,
      location_url: location?.url,
      general_instructions: form.instructions.trim() || undefined,
      stations: choicesToPayload(form.choices),
    }
  }

  async function submit(issue: boolean) {
    setError(null)
    const payload = buildPayload()
    if (!payload) return
    if (issue) {
      const reds = Object.values(form.choices).filter((c) => c.level === 'roja').length
      const yellows = chosen - reds
      const noPlace = !form.url.trim() && !form.reference.trim()
      const ok = await confirm({
        title: drill ? '¿Emitir el simulacro?' : '¿Emitir la convocatoria?',
        message: `${yellows} ${yellows === 1 ? 'cuartel en amarilla' : 'cuarteles en amarilla'} y ${reds} en roja directa. ${
          drill ? 'Los avisos llevan la leyenda "SIMULACRO — NO MOVILIZAR RECURSOS".' : 'Los avisos salen de inmediato.'
        }${noPlace ? ' No cargaste enlace de ubicación ni referencia: los cuarteles no sabrán dónde ir.' : ''}`,
        confirmLabel: drill ? 'Emitir simulacro' : 'Emitir convocatoria',
      })
      if (!ok) return
    }
    setBusy(true)
    try {
      const result = await createAlert(payload, issue)
      if (key) removeLocalDraft(key)
      navigate(`${ALERTS_PATH}/${result.id}`, { replace: true, state: { notice: issue ? `Convocatoria ${result.code} emitida. Los avisos ya salieron.` : `Borrador ${result.code} guardado. Todavía no se avisó a nadie.` } })
    } catch (err) {
      setError(describeSupabaseError(err, 'No pudimos crear la convocatoria.'))
      setBusy(false)
    }
  }

  return (
    <>
    {/* Detrás del formulario (que ocupa la pantalla) queda el título de la página: es lo que ve y lee quien tiene el formulario cerrado o un lector de pantalla. */}
    <div className="page-header">
      <div>
        <h1 className="page-title">{drill ? 'Nuevo simulacro' : 'Nueva convocatoria'}</h1>
        <p className="page-subtitle">Completá los datos y elegí los cuarteles a convocar. Los avisos salen apenas se emite.</p>
      </div>
    </div>
    <FormSheet
      title={drill ? 'Nuevo simulacro' : 'Nueva convocatoria'}
      subtitle={drill ? undefined : 'Los avisos salen apenas la emitís.'}
      dirty={dirty}
      busy={busy}
      discardMessage="Lo que cargaste queda guardado en este teléfono: si volvés a esta pantalla lo recuperás."
      onClose={closeSheet}
      banner={
        drill ? (
          <div className="ra-drill-banner" role="note">
            {DRILL_BANNER}
          </div>
        ) : undefined
      }
      footer={
        <>
          <button type="submit" form={FORM_ID} className={`btn ${drill ? 'btn-primary' : 'btn-danger'} btn-lg grow`} disabled={busy || chosen === 0}>
            {busy ? 'Enviando…' : drill ? 'Emitir simulacro' : 'Emitir convocatoria'}
          </button>
          <button type="button" className="btn btn-outlined btn-lg" onClick={() => void submit(false)} disabled={busy || chosen === 0} aria-label="Guardar como borrador">
            Borrador
          </button>
        </>
      }
    >
      {wantsDrill && !canDrill && (
        <p className="alert alert-warning" role="status">
          Solo la Coordinación Regional e Informática y Estadística pueden iniciar simulacros. Esta es una convocatoria real.
        </p>
      )}
      {drill && (
        <p className="ra-muted">
          Un simulacro recorre el mismo circuito que una convocatoria real, queda registrado y se informa aparte.{' '}
          <Link to={`${ALERTS_PATH}/simulacro-rapido`}>Para probar rápido, usá el simulacro rápido.</Link>
        </p>
      )}
      {restored && (
        <p className="alert alert-info" role="status">
          Recuperamos lo que estabas cargando.{' '}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setForm(EMPTY)
              setRestored(false)
              if (key) removeLocalDraft(key)
            }}
          >
            Empezar de nuevo
          </button>
        </p>
      )}

      <form
        id={FORM_ID}
        className="ra-form"
        onSubmit={(event) => {
          event.preventDefault()
          void submit(true)
        }}
        noValidate
      >
        <div className="field">
          <label htmlFor="ra-new-requesting">Cuartel que solicita la colaboración</label>
          <select id="ra-new-requesting" value={form.requesting} onChange={(event) => patch({ requesting: event.target.value })} disabled={busy}>
            <option value="">Elegí un cuartel…</option>
            {(stations ?? []).map((station) => (
              <option key={station.id} value={station.id}>
                {station.name}
              </option>
            ))}
            <option value="__otro">Otro (escribir)</option>
          </select>
        </div>
        {form.requesting === '__otro' && (
          <div className="field">
            <label htmlFor="ra-new-requesting-other">Quién solicita</label>
            <input id="ra-new-requesting-other" type="text" maxLength={120} value={form.requestingOther} onChange={(event) => patch({ requestingOther: event.target.value })} disabled={busy} />
          </div>
        )}
        <div className="field">
          <label htmlFor="ra-new-desc">Qué ocurre</label>
          <textarea id="ra-new-desc" rows={3} maxLength={1000} value={form.description} onChange={(event) => patch({ description: event.target.value })} disabled={busy} />
          <p className="field-help">Es lo primero que lee quien recibe el aviso.</p>
        </div>

        <LocationFields url={form.url} reference={form.reference} onUrl={(url) => patch({ url })} onReference={(reference) => patch({ reference })} disabled={busy} urlError={linkError} />

        <details className="ra-more">
          <summary>Más datos (opcional)</summary>
          <div className="field">
            <label htmlFor="ra-new-collab">Colaboración necesaria</label>
            <textarea id="ra-new-collab" rows={2} maxLength={1000} value={form.collaboration} onChange={(event) => patch({ collaboration: event.target.value })} disabled={busy} />
          </div>
          <div className="field">
            <label htmlFor="ra-new-instr">Instrucciones generales</label>
            <textarea id="ra-new-instr" rows={3} maxLength={1500} value={form.instructions} onChange={(event) => patch({ instructions: event.target.value })} disabled={busy} />
            <p className="field-help">La instrucción extra para quienes pasen a roja se agrega después, al pasar a roja.</p>
          </div>
        </details>

        <h2 className="ra-section-title">Cuarteles a convocar</h2>
        {!stations && !error && <p className="loading-state">Cargando cuarteles…</p>}
        {stations && <StationSelector stations={stations} value={form.choices} onChange={(choices) => patch({ choices })} drill={drill} disabled={busy} />}

        {error && (
          <p className="alert alert-danger" role="alert">
            {error}
          </p>
        )}
      </form>
    </FormSheet>
    </>
  )
}

// Todas las pantallas del módulo comparten el encabezado y el menú de la aplicación; el formulario se abre encima, a pantalla completa.
export default function AlertaNuevaPage() {
  return (
    <AppShell title="Alertas Regionales">
      <AlertaNuevaPageContent />
    </AppShell>
  )
}
