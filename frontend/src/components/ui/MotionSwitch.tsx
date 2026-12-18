import { useMotionPref } from '../../hooks/useMotionPref'

// Interruptor «Animaciones» (Ingreso y Mi perfil y ajustes). Apagado, o con «reducir movimiento» en el sistema, la interfaz queda
// completa y quieta: ver lib/motionPref.ts. Se guarda en este aparato y se aplica antes del primer dibujo.
export function MotionSwitch({ id = 'motion-switch' }: { id?: string }) {
  const { enabled, systemReduced, setEnabled } = useMotionPref()
  const on = enabled && !systemReduced
  return (
    <div className="motion-switch">
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={on}
        aria-describedby={`${id}-hint`}
        className="motion-switch-button"
        disabled={systemReduced}
        onClick={() => setEnabled(!enabled)}
      >
        <span className="motion-switch-label">Animaciones</span>
        <span className="motion-switch-track" aria-hidden="true">
          <span className="motion-switch-thumb" />
        </span>
        <span className="motion-switch-state">{on ? 'Activadas' : 'Desactivadas'}</span>
      </button>
      <p id={`${id}-hint`} className="motion-switch-hint">
        {systemReduced ? 'Tu dispositivo pide reducir el movimiento: se respeta.' : 'Apagadas, nada se desplaza ni se agranda; todo sigue funcionando igual.'}
      </p>
    </div>
  )
}
