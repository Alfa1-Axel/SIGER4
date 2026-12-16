import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import { Icon } from '../ui/Icon'
import { NumberStepper } from '../ui/NumberStepper'
import { useAuth } from '../../hooks/useAuth'
import { fetchStationVehicles, saveSheet } from '../../lib/api/regionalAlerts'
import type { AlertStation, SheetUnitInput, StationVehicle } from '../../lib/api/regionalAlerts'
import { describeSupabaseError } from '../../lib/api/errors'
import { localDraftKey, readLocalDraft, removeLocalDraft, writeLocalDraft } from '../../lib/localDrafts'
import { formatLiters } from '../../lib/regionalAlerts'
import type { SheetRow } from '../../lib/regionalAlertForms'

// Ficha de recursos de un cuartel: una fila por unidad (móvil real del cuartel), con efectivos, equipamiento y responsable.
// Los litros de agua salen del móvil y no se editan. Quien recibe el aviso la completa; se guarda sola en el servidor unos
// segundos después de la última tecla (queda como borrador) y, mientras no llegue, hay una copia en esta pestaña. La
// Coordinación la edita con "Guardar cambios" (cada guardado queda registrado antes/después y avisa al cuartel).

function toPayload(rows: SheetRow[]): SheetUnitInput[] {
  return rows.map((row) => ({ vehicle_id: row.vehicle_id, personnel_count: row.personnel_count, equipment: row.equipment.trim(), responsible_name: row.responsible_name.trim() }))
}

function rowsFromStation(station: AlertStation): SheetRow[] {
  return station.units.map((unit) => ({
    key: unit.vehicle_id,
    vehicle_id: unit.vehicle_id,
    personnel_count: unit.personnel_count,
    equipment: unit.equipment ?? '',
    responsible_name: unit.responsible_name,
  }))
}

type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'offline'

export interface SheetFormHandle {
  // Guarda lo pendiente y devuelve la versión de la ficha en el servidor (o null si hay un problema que ya se mostró).
  flush: () => Promise<number | null>
  rows: SheetRow[]
}

interface SheetFormProps {
  station: AlertStation
  mode: 'receptor' | 'coordinacion'
  // Se llama con lo último guardado para que la pantalla de arriba pueda enviar la ficha o marcar la salida.
  handleRef?: MutableRefObject<SheetFormHandle | null>
  onSaved: () => void
}

export function SheetForm({ station, mode, handleRef, onSaved }: SheetFormProps) {
  const { profile } = useAuth()
  const [vehicles, setVehicles] = useState<StationVehicle[] | null>(null)
  const [rows, setRows] = useState<SheetRow[]>(() => rowsFromStation(station))
  const [status, setStatus] = useState<SaveStatus>('idle')
  const [error, setError] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<Date | null>(null)
  const [pick, setPick] = useState('')
  const versionRef = useRef(station.sheet_version)
  const dirtyRef = useRef(false)
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const savingRef = useRef<Promise<number | null> | null>(null)
  const timerRef = useRef<number | null>(null)
  const keyRef = useRef<string | null>(null)
  keyRef.current = profile ? localDraftKey(profile.id, 'regional_alert_sheet', station.id) : null
  const auto = mode === 'receptor'

  useEffect(() => {
    let active = true
    fetchStationVehicles(station.id)
      .then((list) => active && setVehicles(list))
      .catch((err) => active && setError(describeSupabaseError(err, 'No pudimos cargar los móviles del cuartel.')))
    return () => {
      active = false
    }
  }, [station.id])

  // Al abrir: si había una copia sin enviar en esta pestaña (recarga, corte de red) y la ficha del servidor no cambió, se recupera.
  useEffect(() => {
    const key = keyRef.current
    if (!key) return
    const local = readLocalDraft(key)
    if (!local || local.synced) return
    const payload = local.payload as { baseVersion?: number; rows?: SheetRow[] } | null
    if (payload && payload.baseVersion === station.sheet_version && Array.isArray(payload.rows) && payload.rows.length > 0) {
      setRows(payload.rows)
      dirtyRef.current = true
      setStatus('dirty')
    } else {
      removeLocalDraft(key)
    }
    // Una sola vez al abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Si el servidor trae una ficha distinta (otra persona, la Coordinación) y acá no hay cambios sin guardar, se toma la nueva.
  useEffect(() => {
    if (dirtyRef.current) return
    versionRef.current = station.sheet_version
    setRows(rowsFromStation(station))
  }, [station])

  const vehicleById = useMemo(() => new Map((vehicles ?? []).map((v) => [v.id, v])), [vehicles])
  const available = (vehicles ?? []).filter((v) => !rows.some((row) => row.vehicle_id === v.id))

  const persist = useCallback(async (): Promise<number | null> => {
    if (savingRef.current) await savingRef.current.catch(() => null)
    const current = rowsRef.current
    if (!dirtyRef.current) return versionRef.current
    const run = (async () => {
      setStatus('saving')
      setError(null)
      try {
        const result = await saveSheet(station.id, toPayload(current), versionRef.current)
        versionRef.current = result.sheet_version
        if (JSON.stringify(rowsRef.current) === JSON.stringify(current)) {
          dirtyRef.current = false
          if (keyRef.current) removeLocalDraft(keyRef.current)
          setStatus('saved')
        } else {
          setStatus('dirty')
        }
        setSavedAt(new Date())
        onSaved()
        return result.sheet_version
      } catch (err) {
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false
        setStatus(offline ? 'offline' : 'error')
        setError(offline ? 'Sin conexión: lo que cargaste sigue en esta pantalla y se guarda apenas vuelva.' : describeSupabaseError(err, 'No pudimos guardar la ficha.'))
        return null
      }
    })()
    savingRef.current = run
    const result = await run
    savingRef.current = null
    return result
  }, [station.id, onSaved])

  // Copia en la pestaña + guardado en el servidor poco después del último cambio (solo quien recibe el aviso).
  function change(next: SheetRow[]) {
    setRows(next)
    rowsRef.current = next
    dirtyRef.current = true
    setStatus('dirty')
    if (keyRef.current) writeLocalDraft(keyRef.current, { savedAt: new Date().toISOString(), payload: { baseVersion: versionRef.current, rows: next }, synced: false })
    if (!auto) return
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => void persist(), 1500)
  }

  // Reintento al volver la conexión.
  useEffect(() => {
    const online = () => {
      if (dirtyRef.current && auto) void persist()
    }
    window.addEventListener('online', online)
    return () => window.removeEventListener('online', online)
  }, [auto, persist])

  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    },
    [],
  )

  useEffect(() => {
    if (!handleRef) return
    handleRef.current = {
      get rows() {
        return rowsRef.current
      },
      flush: async () => {
        if (timerRef.current) window.clearTimeout(timerRef.current)
        if (!dirtyRef.current) return versionRef.current
        return persist()
      },
    }
    return () => {
      handleRef.current = null
    }
  }, [handleRef, persist])

  function addUnit() {
    const vehicle = vehicleById.get(pick)
    if (!vehicle) return
    change([...rows, { key: vehicle.id, vehicle_id: vehicle.id, personnel_count: 0, equipment: '', responsible_name: station.responsible_name ?? '' }])
    setPick('')
  }

  function update(key: string, patch: Partial<SheetRow>) {
    change(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  }

  function remove(key: string) {
    change(rows.filter((row) => row.key !== key))
  }

  const totals = useMemo(() => {
    let personnel = 0
    let water = 0
    for (const row of rows) {
      personnel += row.personnel_count
      water += vehicleById.get(row.vehicle_id)?.water_capacity_liters ?? 0
    }
    return { units: rows.length, personnel, water }
  }, [rows, vehicleById])

  const statusText =
    status === 'saving'
      ? 'Guardando…'
      : status === 'saved' && savedAt
        ? `Guardado ${savedAt.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })}`
        : status === 'dirty'
          ? auto
            ? 'Cambios sin guardar (se guardan solos)'
            : 'Cambios sin guardar'
          : status === 'offline'
            ? 'Sin conexión: se guarda cuando vuelva'
            : status === 'error'
              ? 'No se pudo guardar'
              : ''

  return (
    <div className="ra-sheet-form">
      {vehicles && vehicles.length === 0 && (
        <p className="alert alert-warning" role="status">
          Este cuartel no tiene móviles operativos cargados. Cargalos en Cuarteles antes de armar la ficha, o pedí ayuda a la Coordinación.
        </p>
      )}
      {rows.map((row, index) => {
        const vehicle = vehicleById.get(row.vehicle_id)
        const fromSheet = station.units.find((unit) => unit.vehicle_id === row.vehicle_id)
        const water = vehicle?.water_capacity_liters ?? fromSheet?.water_capacity_liters ?? null
        const label = vehicle?.internal_code ?? fromSheet?.vehicle_label ?? 'Móvil'
        const type = vehicle?.vehicle_type ?? fromSheet?.vehicle_type ?? null
        return (
          <fieldset key={row.key} className="ra-unit-card">
            <legend>
              Unidad {index + 1}: {label}
              {type ? ` · ${type}` : ''}
            </legend>
            <p className="ra-muted ra-unit-water">
              <Icon name="info" size={14} /> Capacidad de agua del móvil: <strong>{formatLiters(water)}</strong> (viene del móvil, no se edita)
            </p>
            <NumberStepper label="Efectivos en la unidad" value={row.personnel_count} min={0} max={999} onChange={(value) => update(row.key, { personnel_count: value })} />
            <div className="field">
              <label htmlFor={`ra-resp-${row.key}`}>Responsable de la unidad</label>
              <input id={`ra-resp-${row.key}`} type="text" maxLength={120} value={row.responsible_name} onChange={(event) => update(row.key, { responsible_name: event.target.value })} autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor={`ra-eq-${row.key}`}>Equipamiento (texto libre)</label>
              <textarea id={`ra-eq-${row.key}`} rows={2} maxLength={600} value={row.equipment} onChange={(event) => update(row.key, { equipment: event.target.value })} />
            </div>
            <button type="button" className="btn btn-danger-outline btn-sm" onClick={() => remove(row.key)}>
              <Icon name="trash" size={14} /> Quitar la unidad
            </button>
          </fieldset>
        )
      })}
      {vehicles && available.length > 0 && (
        <div className="ra-add-unit">
          <div className="field">
            <label htmlFor="ra-add-vehicle">Agregar una unidad</label>
            <select id="ra-add-vehicle" value={pick} onChange={(event) => setPick(event.target.value)}>
              <option value="">Elegí un móvil del cuartel…</option>
              {available.map((vehicle) => (
                <option key={vehicle.id} value={vehicle.id}>
                  {vehicle.internal_code}
                  {vehicle.vehicle_type ? ` · ${vehicle.vehicle_type}` : ''}
                  {vehicle.water_capacity_liters ? ` · ${formatLiters(vehicle.water_capacity_liters)}` : ''}
                </option>
              ))}
            </select>
          </div>
          <button type="button" className="btn btn-outlined" onClick={addUnit} disabled={!pick}>
            <Icon name="plus" size={16} /> Agregar
          </button>
        </div>
      )}
      <p className="ra-totals" aria-live="polite">
        <strong>Total:</strong> {totals.units} {totals.units === 1 ? 'unidad' : 'unidades'} · {totals.personnel} efectivos · {formatLiters(totals.water)} de agua
      </p>
      <p className={`ra-save-status ra-save-${status}`} role="status">
        {statusText}
      </p>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {!auto && (
        <button type="button" className="btn btn-primary" onClick={() => void persist()} disabled={status === 'saving' || status === 'idle' || status === 'saved'}>
          {status === 'saving' ? 'Guardando…' : 'Guardar cambios'}
        </button>
      )}
    </div>
  )
}
