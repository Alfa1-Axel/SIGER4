import { AppShell } from '../components/layout/AppShell'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AccessDenied } from '../components/ui/AccessDenied'
import { FormSheet } from '../components/ui/FormSheet'
import { LocationFields } from '../components/regionalAlerts/LocationFields'
import { StationSelector } from '../components/regionalAlerts/StationSelector'
import { choicesToPayload, stationsWithoutReceivers } from '../lib/regionalAlertForms'
import type { StationChoices } from '../lib/regionalAlertForms'
import { DRILL_DEFAULTS, buildDrillPayload, defaultDrillScenario, drillHeadline, drillScenarioProblem } from '../lib/regionalAlertDrillTemplate'
import type { DrillScenario } from '../lib/regionalAlertDrillTemplate'
import { parseLocationLink } from '../lib/locationLink'
import { useAuth } from '../hooks/useAuth'
import { useCloseRoute } from '../hooks/useCloseRoute'
import { useConfirm } from '../hooks/useConfirm'
import { useRegionalAlerts } from '../hooks/useRegionalAlerts'
import { createAlert, fetchStationsOverview } from '../lib/api/regionalAlerts'
import type { AlertLevel, StationOverview } from '../lib/api/regionalAlerts'
import { describeSupabaseError } from '../lib/api/errors'
import { localDraftKey, readLocalDraft, removeLocalDraft, writeLocalDraft } from '../lib/localDrafts'
import { ALERTS_PATH, DRILL_BANNER } from '../lib/regionalAlerts'

// Simulacro rápido: para probar el circuito completo (aviso, confirmación, ficha, movilización, retorno) sin cargar una
// convocatoria entera. Se pregunta solo a quién se convoca y con qué nivel arranca; todo lo demás sale de un escenario preestablecido
// (lib/regionalAlertDrillTemplate.ts) que se puede cambiar solo para esta corrida en "Modificar datos del simulacro".
//
// Es un simulacro de verdad: recorre las mismas reglas que una convocatoria (confirmaciones, repeticiones, estados, auditoría), no se
// mezcla en las estadísticas con las reales y lleva siempre la leyenda "SIMULACRO — NO MOVILIZAR RECURSOS". Una roja directa sigue
// exigiendo la ficha rápida antes de marcar la unidad como desplazándose.

const FORM_ID = 'ra-quick-drill-form'

interface DraftState {
  choices: StationChoices
  level: AlertLevel
  scenario: DrillScenario
}

function AlertaSimulacroRapidoContent() {
  const { profile } = useAuth()
  const { access, loaded } = useRegionalAlerts()
  const navigate = useNavigate()
  const closeSheet = useCloseRoute(ALERTS_PATH)
  const confirm = useConfirm()
  const [stations, setStations] = useState<StationOverview[] | null>(null)
  const [choices, setChoices] = useState<StationChoices>({})
  const [level, setLevel] = useState<AlertLevel>('amarilla')
  const [scenario, setScenario] = useState<DrillScenario>(defaultDrillScenario)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Copia local de lo elegido (sobrevive a una recarga o a que el sistema cierre la aplicación en segundo plano); se borra al iniciar.
  const key = profile ? localDraftKey(profile.id, 'regional_alert_quick_drill', 'simulacro_rapido') : null
  const readyRef = useRef(false)
  useEffect(() => {
    if (!key) return
    const local = readLocalDraft(key)
    const saved = local && !local.synced ? (local.payload as Partial<DraftState> | null) : null
    if (saved) {
      if (saved.level === 'amarilla' || saved.level === 'roja') setLevel(saved.level)
      if (saved.choices && typeof saved.choices === 'object') setChoices(saved.choices)
      if (saved.scenario && typeof saved.scenario === 'object') setScenario({ ...defaultDrillScenario(), ...saved.scenario })
    }
    readyRef.current = true
  }, [key])

  useEffect(() => {
    let active = true
    fetchStationsOverview()
      .then((rows) => active && setStations(rows))
      .catch((err) => active && setError(describeSupabaseError(err, 'No pudimos cargar los cuarteles.')))
    return () => {
      active = false
    }
  }, [])

  // El nivel se aplica a todos los cuarteles elegidos; si cambia, se actualiza la elección completa.
  function changeLevel(next: AlertLevel) {
    setLevel(next)
    setChoices((prev) => Object.fromEntries(Object.entries(prev).map(([id, choice]) => [id, { ...choice, level: next }])))
  }

  const chosen = Object.keys(choices).length
  const edited = (Object.keys(DRILL_DEFAULTS) as Array<keyof DrillScenario>).some((key) => scenario[key] !== DRILL_DEFAULTS[key])
  const dirty = chosen > 0 || level !== 'amarilla' || edited
  useEffect(() => {
    if (!key || !readyRef.current) return
    if (!dirty) {
      removeLocalDraft(key)
      return
    }
    writeLocalDraft(key, { savedAt: new Date().toISOString(), payload: { choices, level, scenario } satisfies DraftState, synced: false })
  }, [key, dirty, choices, level, scenario])
  const problems = useMemo(() => (stations ? stationsWithoutReceivers(choices, stations, true) : []), [choices, stations])
  const link = useMemo(() => parseLocationLink(scenario.locationUrl), [scenario.locationUrl])
  const linkError = link && !link.ok ? link.reason : null

  if (loaded && !(access.is_informatica || access.is_coordinator)) {
    return <AccessDenied title="Simulacro rápido" message="Solo la Coordinación Regional e Informática y Estadística pueden iniciar simulacros." backTo={ALERTS_PATH} backLabel="Volver a Alertas Regionales" />
  }

  async function submit() {
    setError(null)
    if (chosen === 0) {
      setError('Elegí a qué cuarteles se convoca el simulacro.')
      return
    }
    if (problems.length > 0) {
      setError(`Sin receptores: ${problems.join(', ')}. Elegí al menos uno para cada cuartel.`)
      return
    }
    const problem = drillScenarioProblem(scenario)
    if (problem) {
      setError(problem)
      return
    }
    const ok = await confirm({
      title: '¿Iniciar el simulacro?',
      message: `Se convoca a ${chosen} ${chosen === 1 ? 'cuartel' : 'cuarteles'} en ${level === 'roja' ? 'roja directa' : 'amarilla'}. Los avisos salen ahora y llevan la leyenda "${DRILL_BANNER}". No se moviliza ningún recurso real.`,
      confirmLabel: 'Iniciar simulacro',
    })
    if (!ok) return
    setBusy(true)
    try {
      const result = await createAlert(buildDrillPayload(scenario, choicesToPayload(choices)), true)
      if (key) removeLocalDraft(key)
      navigate(`${ALERTS_PATH}/${result.id}`, { replace: true, state: { notice: `Simulacro ${result.code} iniciado. Los avisos ya salieron.` } })
    } catch (err) {
      setError(describeSupabaseError(err, 'No pudimos iniciar el simulacro.'))
      setBusy(false)
    }
  }

  const patch = (next: Partial<DrillScenario>) => setScenario((prev) => ({ ...prev, ...next }))

  return (
    <>
    <div className="page-header">
      <div>
        <h1 className="page-title">Simulacro rápido</h1>
        <p className="page-subtitle">Elegí a quién se convoca y con qué nivel arranca el simulacro. No se moviliza ningún recurso real.</p>
      </div>
    </div>
    <FormSheet
      title="Simulacro rápido"
      subtitle="Elegí a quién se convoca y con qué nivel arranca."
      dirty={dirty}
      busy={busy}
      discardMessage="Todavía no se envió nada: si salís, se pierde lo que elegiste."
      onClose={closeSheet}
      banner={
        <div className="ra-drill-banner" role="note">
          {DRILL_BANNER}
        </div>
      }
      footer={
        <>
          <button type="submit" form={FORM_ID} className={`btn btn-lg grow ${level === 'roja' ? 'btn-danger' : 'btn-primary'}`} disabled={busy || chosen === 0}>
            {busy ? 'Enviando…' : `Iniciar simulacro${level === 'roja' ? ' en roja' : ''}`}
          </button>
        </>
      }
    >
      <form
        id={FORM_ID}
        className="ra-form"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
        noValidate
      >
        <h2 className="ra-section-title">1. Nivel con que arranca</h2>
        <div className="ra-level-cards" role="radiogroup" aria-label="Nivel inicial del simulacro">
          <label className={`ra-level-card is-yellow${level === 'amarilla' ? ' is-picked' : ''}`}>
            <input type="radio" name="ra-drill-level" value="amarilla" checked={level === 'amarilla'} onChange={() => changeLevel('amarilla')} disabled={busy} />
            <strong>Amarilla</strong>
            <span>Preparación: confirman recepción y cargan recursos. Se puede pasar a roja después.</span>
          </label>
          <label className={`ra-level-card is-red${level === 'roja' ? ' is-picked' : ''}`}>
            <input type="radio" name="ra-drill-level" value="roja" checked={level === 'roja'} onChange={() => changeLevel('roja')} disabled={busy} />
            <strong>Roja directa</strong>
            <span>Movilización: confirman y completan la ficha rápida antes de marcar la unidad como desplazándose.</span>
          </label>
        </div>

        <h2 className="ra-section-title">2. A quién se convoca</h2>
        {!stations && !error && <p className="loading-state">Cargando cuarteles…</p>}
        {stations && <StationSelector stations={stations} value={choices} onChange={setChoices} drill fixedLevel={level} disabled={busy} />}

        <h2 className="ra-section-title">3. Escenario</h2>
        <dl className="ra-drill-summary">
          <div>
            <dt>Título</dt>
            <dd>{drillHeadline(scenario)}</dd>
          </div>
          <div>
            <dt>Mensaje</dt>
            <dd>{scenario.message.trim()}</dd>
          </div>
          {scenario.locationUrl.trim() && (
            <div>
              <dt>Ubicación</dt>
              <dd>{link && link.ok ? `Enlace de ${link.value.providerLabel}` : 'Enlace sin validar'}</dd>
            </div>
          )}
        </dl>

        <details className="ra-more">
          <summary>Modificar datos del simulacro</summary>
          <div className="field">
            <label htmlFor="ra-drill-title">Título</label>
            <input id="ra-drill-title" type="text" maxLength={120} value={scenario.title} onChange={(event) => patch({ title: event.target.value })} disabled={busy} />
          </div>
          <div className="field">
            <label htmlFor="ra-drill-type">Tipo de emergencia</label>
            <input id="ra-drill-type" type="text" maxLength={40} value={scenario.type} onChange={(event) => patch({ type: event.target.value })} disabled={busy} />
          </div>
          <div className="field">
            <label htmlFor="ra-drill-locality">Localidad</label>
            <input id="ra-drill-locality" type="text" maxLength={120} value={scenario.locality} onChange={(event) => patch({ locality: event.target.value })} disabled={busy} />
          </div>
          <div className="field">
            <label htmlFor="ra-drill-message">Mensaje operativo</label>
            <textarea id="ra-drill-message" rows={4} maxLength={900} value={scenario.message} onChange={(event) => patch({ message: event.target.value })} disabled={busy} />
            <p className="field-help">Tiene que dejar claro que es un ejercicio. La leyenda &ldquo;{DRILL_BANNER}&rdquo; se agrega siempre.</p>
          </div>
          <LocationFields url={scenario.locationUrl} reference="" onUrl={(locationUrl) => patch({ locationUrl })} onReference={() => undefined} disabled={busy} urlError={linkError} hideReference />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setScenario(defaultDrillScenario())} disabled={busy || !edited}>
            Volver a los datos predefinidos
          </button>
        </details>

        {error && (
          <p className="alert alert-danger" role="alert">
            {error}
          </p>
        )}
        <p className="ra-muted">
          ¿Necesitás otro escenario completo? <Link to={`${ALERTS_PATH}/nueva?tipo=simulacro`}>Armá un simulacro personalizado.</Link>
        </p>
      </form>
    </FormSheet>
    </>
  )
}

export default function AlertaSimulacroRapidoPage() {
  return (
    <AppShell title="Alertas Regionales">
      <AlertaSimulacroRapidoContent />
    </AppShell>
  )
}
