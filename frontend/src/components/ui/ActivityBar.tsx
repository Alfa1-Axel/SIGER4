// Barra de actividad para trabajos que tardan (preparar un informe, descargar o subir un archivo). No inventa porcentajes: sin un
// avance real medido es indeterminada (una franja que recorre la pista); con `progress` (0 a 1, medido de verdad) se llena según el
// valor. Termina en verde (`state="done"`) o en rojo (`state="error"`) con el mensaje que corresponda; el lector de pantalla recibe
// el texto como aviso educado (aria-live) y no como alerta que interrumpe.

interface ActivityBarProps {
  label: string
  state?: 'working' | 'done' | 'error'
  // Avance real entre 0 y 1; omitirlo si no se conoce.
  progress?: number
}

export function ActivityBar({ label, state = 'working', progress }: ActivityBarProps) {
  const determinate = state === 'working' && typeof progress === 'number' && Number.isFinite(progress)
  const value = determinate ? Math.min(1, Math.max(0, progress as number)) : null
  return (
    <div className={`activity-bar${state === 'done' ? ' is-done' : state === 'error' ? ' is-error' : ''}`} role="status" aria-live="polite" aria-busy={state === 'working'}>
      <p className="activity-bar-label">{label}</p>
      <div
        className="activity-bar-track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value === null ? undefined : Math.round(value * 100)}
      >
        <div className={`activity-bar-fill${determinate ? ' is-determinate' : ''}`} style={determinate ? { transform: `scaleX(${value})` } : undefined} />
      </div>
    </div>
  )
}
