import { useId } from 'react'
import { parseLocationLink } from '../../lib/locationLink'

interface LocationFieldsProps {
  url: string
  reference: string
  onUrl: (value: string) => void
  onReference: (value: string) => void
  disabled?: boolean
  // Motivo por el que el enlace no sirve (lo calcula quien arma el formulario con parseLocationLink).
  urlError?: string | null
  // Sin el campo de referencia (el simulacro rápido toma la localidad de su escenario).
  hideReference?: boolean
}

// Ubicación de una convocatoria: solo un enlace (Google Maps, Apple Maps, Waze u otro) y una referencia en texto libre. Nunca se
// piden latitud ni longitud; si el enlace las trae se guardan por dentro (ver lib/locationLink.ts).
export function LocationFields({ url, reference, onUrl, onReference, disabled = false, urlError = null, hideReference = false }: LocationFieldsProps) {
  const id = useId()
  const parsed = parseLocationLink(url)
  const ok = parsed && parsed.ok ? parsed.value : null
  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-url`}>Enlace de ubicación</label>
        <input
          id={`${id}-url`}
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={500}
          value={url}
          onChange={(event) => onUrl(event.target.value)}
          placeholder="Pegá el enlace del mapa"
          disabled={disabled}
          aria-invalid={urlError ? true : undefined}
          aria-describedby={`${id}-url-help`}
        />
        <p id={`${id}-url-help`} className={urlError ? 'field-error' : 'field-help'} role={urlError ? 'alert' : undefined} aria-live="polite">
          {urlError ?? (ok ? `Enlace de ${ok.providerLabel} listo. Quien reciba el aviso lo abre con un toque.` : 'Opcional. Sirve el enlace de Google Maps, Apple Maps, Waze u otro mapa. No hace falta cargar coordenadas.')}
        </p>
      </div>
      {!hideReference && (
      <div className="field">
        <label htmlFor={`${id}-ref`}>Referencia o indicaciones</label>
        <textarea
          id={`${id}-ref`}
          rows={2}
          maxLength={300}
          value={reference}
          onChange={(event) => onReference(event.target.value)}
          placeholder="Ej.: camino rural km 14, frente a la cantera"
          disabled={disabled}
        />
        <p className="field-help">Opcional. Texto libre para llegar o para ubicar el lugar.</p>
      </div>
      )}
    </>
  )
}
