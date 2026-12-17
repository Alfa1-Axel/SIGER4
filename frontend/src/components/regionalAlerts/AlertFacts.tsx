import { Icon } from '../ui/Icon'
import { locationTarget } from '../../lib/locationLink'

interface AlertFactsProps {
  description: string
  collaboration?: string | null
  requestingStation?: string | null
  referencePoint?: string | null
  locationUrl?: string | null
  // Las coordenadas guardadas no se muestran como números: solo sirven para armar el enlace si la convocatoria no trae uno.
  latitude?: number | null
  longitude?: number | null
  instructions?: string | null
  // Instrucción extra que solo corresponde a la alerta roja.
  redInstructions?: string | null
}

// Botón grande para abrir la ubicación: pensado para tocarlo con el pulgar, con guantes o apurado.
export function LocationButton({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="btn btn-outlined ra-map-btn">
      <Icon name="mapPin" size={18} /> Abrir ubicación en {label}
    </a>
  )
}

// Datos de la convocatoria tal como los lee quien tiene que actuar: qué pasó, qué se necesita, dónde y qué hacer.
export function AlertFacts({ description, collaboration, requestingStation, referencePoint, locationUrl, latitude, longitude, instructions, redInstructions }: AlertFactsProps) {
  const target = locationTarget(locationUrl, latitude, longitude)
  return (
    <dl className="ra-facts">
      <div>
        <dt>Qué ocurre</dt>
        <dd>{description}</dd>
      </div>
      {requestingStation && (
        <div>
          <dt>Cuartel que solicita</dt>
          <dd>{requestingStation}</dd>
        </div>
      )}
      {collaboration && (
        <div>
          <dt>Colaboración necesaria</dt>
          <dd>{collaboration}</dd>
        </div>
      )}
      {(referencePoint || target) && (
        <div>
          <dt>Lugar</dt>
          <dd>
            {referencePoint && <span className="ra-facts-place">{referencePoint}</span>}
            {target && <LocationButton href={target.href} label={target.label} />}
          </dd>
        </div>
      )}
      {instructions && (
        <div>
          <dt>Instrucciones generales</dt>
          <dd>{instructions}</dd>
        </div>
      )}
      {redInstructions && (
        <div className="ra-facts-red">
          <dt>Instrucción de la alerta roja</dt>
          <dd>{redInstructions}</dd>
        </div>
      )}
    </dl>
  )
}
