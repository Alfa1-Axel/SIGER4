import { Icon } from '../ui/Icon'
import { buildMapsUrl, normalizeUrl } from '../../lib/contact'

interface AlertFactsProps {
  description: string
  collaboration?: string | null
  requestingStation?: string | null
  referencePoint?: string | null
  locationUrl?: string | null
  latitude?: number | null
  longitude?: number | null
  instructions?: string | null
  // Instrucción extra que solo corresponde a la alerta roja.
  redInstructions?: string | null
}

function hasCoordinates(lat: number | null | undefined, lng: number | null | undefined): lat is number {
  return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)
}

// Datos de la convocatoria tal como los lee quien tiene que actuar: qué pasó, qué se necesita, dónde y qué hacer.
// El enlace de ubicación solo se arma si es http(s): nunca se pone un enlace sin revisar en la pantalla.
export function AlertFacts({ description, collaboration, requestingStation, referencePoint, locationUrl, latitude, longitude, instructions, redInstructions }: AlertFactsProps) {
  const safeLocation = locationUrl ? normalizeUrl(locationUrl) : null
  const coordsUrl = hasCoordinates(latitude, longitude) ? buildMapsUrl(`${latitude},${longitude}`) : null
  const link = safeLocation ?? coordsUrl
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
      {(referencePoint || link || hasCoordinates(latitude, longitude)) && (
        <div>
          <dt>Punto de referencia</dt>
          <dd>
            {referencePoint && <span>{referencePoint}</span>}
            {hasCoordinates(latitude, longitude) && (
              <span className="ra-facts-coords">
                {' '}
                ({latitude!.toFixed(5)}, {longitude!.toFixed(5)})
              </span>
            )}
            {link && (
              <>
                {' '}
                <a href={link} target="_blank" rel="noopener noreferrer" className="ra-facts-link">
                  <Icon name="mapPin" size={14} /> Ver ubicación
                </a>
              </>
            )}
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
