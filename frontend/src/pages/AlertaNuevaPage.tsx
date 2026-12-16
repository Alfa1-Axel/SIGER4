import { AppShell } from '../components/layout/AppShell'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AccessDenied } from '../components/ui/AccessDenied'
import { StationSelector } from '../components/regionalAlerts/StationSelector'
import { choicesToPayload, stationsWithoutReceivers } from '../lib/regionalAlertForms'
import type { StationChoices } from '../lib/regionalAlertForms'
import { useAuth } from '../hooks/useAuth'
import { useConfirm } from '../hooks/useConfirm'
import { useRegionalAlerts } from '../hooks/useRegionalAlerts'
import { createAlert, fetchStationsOverview } from '../lib/api/regionalAlerts'
import type { CreateAlertInput, StationOverview } from '../lib/api/regionalAlerts'
import { describeSupabaseError } from '../lib/api/errors'
import { normalizeUrl } from '../lib/contact'
import { localDraftKey, readLocalDraft, removeLocalDraft, writeLocalDraft } from '../lib/localDrafts'
import { ALERTS_PATH, DRILL_BANNER } from '../lib/regionalAlerts'

interface FormState {
  requesting: string // id de cuartel, '' (sin elegir) o '__otro'
  requestingOther: string
  description: string
  collaboration: string
  reference: string
  lat: string
  lng: string
  url: string
  instructions: string
  choices: StationChoices
}

const EMPTY: FormState = { requesting: '', requestingOther: '', description: '', collaboration: '', reference: '', lat: '', lng: '', url: '', instructions: '', choices: {} }

function coordinate(text: string, min: number, max: number): number | null | 'invalid' {
  const clean = text.trim().replace(',', '.')
  if (!clean) return null
  const value = Number(clean)
  return Number.isFinite(value) && value >= min && value <= max ? value : 'invalid'
}

function AlertaNuevaPageContent() {
  const { profile } = useAuth()
  const { access, loaded } = useRegionalAlerts()
  const navigate = useNavigate()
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

  // Copia en esta pestaña de lo que se está cargando (sobrevive a una recarga o a un corte de red); se borra al crear.
  useEffect(() => {
    if (!key) return
    const local = readLocalDraft(key)
    if (local && !local.synced && local.payload) {
      setForm({ ...EMPTY, ...(local.payload as Partial<FormState>) })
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
    const latitude = coordinate(form.lat, -90, 90)
    const longitude = coordinate(form.lng, -180, 180)
    if (latitude === 'invalid' || longitude === 'invalid') {
      setError('Las coordenadas no son válidas. Ejemplo: -31.63330 y -60.70000.')
      return null
    }
    if ((latitude === null) !== (longitude === null)) {
      setError('Cargá latitud y longitud juntas, o dejá las dos vacías.')
      return null
    }
    const cleanUrl = form.url.trim() ? normalizeUrl(form.url) : null
    if (form.url.trim() && !cleanUrl) {
      setError('El enlace de ubicación tiene que empezar con http:// o https://.')
      return null
    }
    return {
      kind: drill ? 'simulacro' : 'real',
      description: form.description.trim(),
      requesting_station_id: form.requesting && form.requesting !== '__otro' ? form.requesting : null,
      requesting_station_name: requestingName,
      collaboration_needed: form.collaboration.trim() || undefined,
      reference_point: form.reference.trim() || undefined,
      latitude,
      longitude,
      location_url: cleanUrl ?? undefined,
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
      const ok = await confirm({
        title: drill ? '¿Emitir el simulacro?' : '¿Emitir la convocatoria?',
        message: `${yellows} ${yellows === 1 ? 'cuartel en amarilla' : 'cuarteles en amarilla'} y ${reds} en roja directa. ${
          drill ? 'Los avisos llevan la leyenda "SIMULACRO — NO MOVILIZAR RECURSOS".' : 'Los avisos salen de inmediato.'
        }`,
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
    <div className="ra-page">
      <Link to={ALERTS_PATH} className="back-link">
        ← Alertas Regionales
      </Link>
      <h1 className="page-title">{drill ? 'Nuevo simulacro' : 'Nueva convocatoria'}</h1>
      {drill && (
        <div className="ra-drill-banner" role="note">
          {DRILL_BANNER}
        </div>
      )}
      {wantsDrill && !canDrill && (
        <p className="alert alert-warning" role="status">
          Solo la Coordinación Regional e Informática y Estadística pueden iniciar simulacros. Esta es una convocatoria real.
        </p>
      )}
      <p className="page-subtitle">
        {drill
          ? 'Un simulacro recorre el mismo circuito que una convocatoria real, queda registrado y se informa aparte. Los avisos dicen claramente que es un simulacro.'
          : 'Cargá lo que ocurre, elegí los cuarteles y su nivel de alerta. Los avisos salen apenas emitís la convocatoria.'}
      </p>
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
        className="card"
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
            <input id="ra-new-requesting-other" type="text" maxLength={200} value={form.requestingOther} onChange={(event) => patch({ requestingOther: event.target.value })} disabled={busy} />
          </div>
        )}
        <div className="field">
          <label htmlFor="ra-new-desc">Qué ocurre</label>
          <textarea id="ra-new-desc" rows={3} maxLength={1500} value={form.description} onChange={(event) => patch({ description: event.target.value })} disabled={busy} />
          <p className="field-help">Texto libre. Es lo primero que lee quien recibe el aviso.</p>
        </div>
        <div className="field">
          <label htmlFor="ra-new-collab">Colaboración necesaria</label>
          <textarea id="ra-new-collab" rows={2} maxLength={1000} value={form.collaboration} onChange={(event) => patch({ collaboration: event.target.value })} disabled={busy} />
        </div>
        <div className="field">
          <label htmlFor="ra-new-ref">Punto de referencia</label>
          <input id="ra-new-ref" type="text" maxLength={300} value={form.reference} onChange={(event) => patch({ reference: event.target.value })} disabled={busy} />
        </div>
        <div className="ra-two-cols">
          <div className="field">
            <label htmlFor="ra-new-lat">Latitud (opcional)</label>
            <input id="ra-new-lat" type="text" inputMode="decimal" value={form.lat} onChange={(event) => patch({ lat: event.target.value })} disabled={busy} />
          </div>
          <div className="field">
            <label htmlFor="ra-new-lng">Longitud (opcional)</label>
            <input id="ra-new-lng" type="text" inputMode="decimal" value={form.lng} onChange={(event) => patch({ lng: event.target.value })} disabled={busy} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="ra-new-url">Enlace de ubicación (opcional)</label>
          <input id="ra-new-url" type="url" inputMode="url" maxLength={500} value={form.url} onChange={(event) => patch({ url: event.target.value })} placeholder="https://" disabled={busy} />
        </div>
        <div className="field">
          <label htmlFor="ra-new-instr">Instrucciones generales</label>
          <textarea id="ra-new-instr" rows={3} maxLength={1500} value={form.instructions} onChange={(event) => patch({ instructions: event.target.value })} disabled={busy} />
          <p className="field-help">La instrucción extra para quienes pasen a roja se agrega después, al pasar a roja.</p>
        </div>

        <h2 className="ra-section-title">Cuarteles</h2>
        {!stations && !error && <p className="loading-state">Cargando cuarteles…</p>}
        {stations && <StationSelector stations={stations} value={form.choices} onChange={(choices) => patch({ choices })} drill={drill} disabled={busy} />}

        {error && (
          <p className="alert alert-danger" role="alert">
            {error}
          </p>
        )}
        <div className="ra-actions-bar ra-sticky-actions">
          <button type="submit" className={`btn ${drill ? 'btn-primary' : 'btn-danger'} btn-lg`} disabled={busy || chosen === 0}>
            {busy ? 'Enviando…' : drill ? 'Emitir simulacro' : 'Emitir convocatoria'}
          </button>
          <button type="button" className="btn btn-outlined" onClick={() => void submit(false)} disabled={busy || chosen === 0}>
            Guardar como borrador
          </button>
        </div>
      </form>
    </div>
  )
}

// Todas las pantallas del módulo comparten el encabezado y el menú de la aplicación.
export default function AlertaNuevaPage() {
  return (
    <AppShell title="Alertas Regionales">
      <AlertaNuevaPageContent />
    </AppShell>
  )
}
