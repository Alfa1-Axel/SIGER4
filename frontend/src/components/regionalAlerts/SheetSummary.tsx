import type { AlertStation } from '../../lib/api/regionalAlerts'
import { formatLiters } from '../../lib/regionalAlerts'

// Recursos declarados por un cuartel (solo lectura): una tarjeta por unidad y los totales. Los litros salen del móvil, no de lo
// que escribió el cuartel.
export function SheetSummary({ station }: { station: Pick<AlertStation, 'units' | 'totals'> }) {
  if (station.units.length === 0) return <p className="ra-muted">Todavía no cargó recursos.</p>
  return (
    <div className="ra-sheet-summary">
      <ul className="ra-unit-list">
        {station.units.map((unit) => (
          <li key={unit.id} className="ra-unit">
            <strong>{unit.vehicle_label}</strong>
            <span className="ra-muted">{unit.vehicle_type ?? 'Móvil'}</span>
            <span>
              {unit.personnel_count} {unit.personnel_count === 1 ? 'efectivo' : 'efectivos'} · {formatLiters(unit.water_capacity_liters)} de agua
            </span>
            <span>Responsable: {unit.responsible_name || '—'}</span>
            {unit.equipment && <span className="ra-unit-equipment">Equipamiento: {unit.equipment}</span>}
          </li>
        ))}
      </ul>
      <p className="ra-totals">
        <strong>Total:</strong> {station.totals.units} {station.totals.units === 1 ? 'unidad' : 'unidades'} · {station.totals.personnel} efectivos · {formatLiters(station.totals.water_liters)}
      </p>
    </div>
  )
}
