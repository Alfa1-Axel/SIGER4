import { useMemo, useState } from 'react'
import { Icon } from '../ui/Icon'
import { ReceiverPickerModal } from './ReceiverPickerModal'
import type { AlertLevel, StationOverview } from '../../lib/api/regionalAlerts'
import type { StationChoices } from '../../lib/regionalAlertForms'

interface StationSelectorProps {
  stations: StationOverview[]
  value: StationChoices
  onChange: (next: StationChoices) => void
  drill: boolean
  disabled?: boolean
  // Cuarteles que no se pueden elegir (ya están en la convocatoria).
  excluded?: Set<string>
  // Simulacro rápido: el nivel lo define quien arma el simulacro para todos los cuarteles, así que no se elige uno por uno. Un cuartel
  // sin receptores configurados se convoca entero (todos sus integrantes), que es lo que pide un simulacro.
  fixedLevel?: AlertLevel
}

// Elegir los cuarteles de una convocatoria: uno por uno (o todos), cada uno en amarilla o en roja. Un cuartel sin receptores
// configurados no se puede convocar salvo que se elijan receptores acá (o, en un simulacro, "todo el cuartel").
export function StationSelector({ stations, value, onChange, drill, disabled = false, excluded, fixedLevel }: StationSelectorProps) {
  const [filter, setFilter] = useState('')
  const [picking, setPicking] = useState<StationOverview | null>(null)

  const visible = useMemo(() => {
    const text = filter.trim().toLowerCase()
    return stations.filter((station) => !excluded?.has(station.id) && (!text || station.name.toLowerCase().includes(text)))
  }, [stations, filter, excluded])

  function toggle(station: StationOverview) {
    const next = { ...value }
    if (next[station.id]) delete next[station.id]
    else if (fixedLevel) next[station.id] = { level: fixedLevel, allMembers: drill && station.receivers.length === 0 ? true : undefined }
    else next[station.id] = { level: 'amarilla' }
    onChange(next)
  }

  function setLevel(station: StationOverview, level: AlertLevel) {
    onChange({ ...value, [station.id]: { ...(value[station.id] ?? {}), level } })
  }

  function setAll(level: AlertLevel | null) {
    if (level === null) {
      onChange({})
      return
    }
    const next: StationChoices = { ...value }
    for (const station of visible) {
      const noReceivers = station.receivers.length === 0
      next[station.id] = { ...(next[station.id] ?? {}), level, ...(fixedLevel && drill && noReceivers && next[station.id]?.allMembers === undefined ? { allMembers: true } : {}) }
    }
    onChange(next)
  }

  const chosen = Object.keys(value).length

  return (
    <div className="ra-selector">
      <div className="ra-selector-tools">
        <div className="field" style={{ marginBottom: 0 }}>
          <label htmlFor="ra-st-filter">Buscar cuartel</label>
          <input id="ra-st-filter" type="search" value={filter} onChange={(event) => setFilter(event.target.value)} autoComplete="off" disabled={disabled} />
        </div>
        <div className="ra-actions-row">
          {fixedLevel ? (
            <button type="button" className="btn btn-outlined btn-sm" onClick={() => setAll(fixedLevel)} disabled={disabled}>
              Todos los cuarteles
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-outlined btn-sm" onClick={() => setAll('amarilla')} disabled={disabled}>
                Todos en amarilla
              </button>
              <button type="button" className="btn btn-outlined btn-sm" onClick={() => setAll('roja')} disabled={disabled}>
                Todos en roja
              </button>
            </>
          )}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAll(null)} disabled={disabled || chosen === 0}>
            Quitar todos
          </button>
        </div>
      </div>
      <p className="ra-muted" aria-live="polite">
        {chosen} {chosen === 1 ? 'cuartel elegido' : 'cuarteles elegidos'}
      </p>
      <ul className="ra-selector-list">
        {visible.map((station) => {
          const choice = value[station.id]
          const configured = station.receivers.length
          const custom = choice?.receivers?.length ?? 0
          const noReceivers = !!choice && configured === 0 && custom === 0 && !(drill && choice.allMembers)
          return (
            <li key={station.id} className={`ra-selector-item${choice ? ' is-chosen' : ''}`}>
              <label className="ra-pick-item">
                <input type="checkbox" checked={!!choice} onChange={() => toggle(station)} disabled={disabled} />
                <span>
                  <strong>{station.name}</strong>
                  <span className="ra-muted">
                    {configured > 0 ? `${configured} ${configured === 1 ? 'receptor configurado' : 'receptores configurados'}` : 'Sin receptores configurados'}
                    {station.vehicles_ready > 0 ? ` · ${station.vehicles_ready} ${station.vehicles_ready === 1 ? 'móvil operativo' : 'móviles operativos'}` : ''}
                  </span>
                </span>
              </label>
              {choice && (
                <div className="ra-selector-options">
                  {!fixedLevel && (
                  <div className="ra-level-toggle" role="group" aria-label={`Nivel de ${station.name}`}>
                    <button type="button" className={`btn btn-sm ${choice.level === 'amarilla' ? 'btn-primary' : 'btn-outlined'}`} aria-pressed={choice.level === 'amarilla'} onClick={() => setLevel(station, 'amarilla')} disabled={disabled}>
                      Amarilla
                    </button>
                    <button type="button" className={`btn btn-sm ${choice.level === 'roja' ? 'btn-danger' : 'btn-outlined'}`} aria-pressed={choice.level === 'roja'} onClick={() => setLevel(station, 'roja')} disabled={disabled}>
                      Roja directa
                    </button>
                  </div>
                  )}
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicking(station)} disabled={disabled}>
                    <Icon name="users" size={14} /> {custom > 0 ? `${custom} receptores elegidos` : 'Elegir receptores'}
                  </button>
                  {drill && (
                    <label className="ra-inline-check">
                      <input
                        type="checkbox"
                        checked={!!choice.allMembers}
                        onChange={(event) => onChange({ ...value, [station.id]: { ...choice, allMembers: event.target.checked } })}
                        disabled={disabled}
                      />
                      Todo el cuartel
                    </label>
                  )}
                  {noReceivers && <span className="field-error">No tiene receptores: elegí al menos uno.</span>}
                </div>
              )}
            </li>
          )
        })}
        {visible.length === 0 && <li className="ra-muted">No hay cuarteles para mostrar.</li>}
      </ul>
      {picking && (
        <ReceiverPickerModal
          stationId={picking.id}
          stationName={picking.name}
          initial={value[picking.id]?.receivers}
          confirmLabel="Usar estos receptores"
          title={`Receptores de ${picking.name} para esta convocatoria`}
          onClose={() => setPicking(null)}
          onConfirm={(ids) => {
            onChange({ ...value, [picking.id]: { ...(value[picking.id] ?? { level: 'amarilla' }), receivers: ids } })
            setPicking(null)
          }}
        />
      )}
    </div>
  )
}
