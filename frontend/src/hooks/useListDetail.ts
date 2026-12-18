import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import type { MouseEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { DETAIL_PARAM, SPLIT_QUERY, isPlainPrimaryClick, pickSelected, rememberReturn, takeReturn } from '../lib/listDetail'

function subscribeSplit(onChange: () => void): () => void {
  const query = window.matchMedia(SPLIT_QUERY)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

const splitNow = () => window.matchMedia(SPLIT_QUERY).matches

// Panel lateral de detalle de una lista. `ids` son todos los elementos de la lista (sin filtrar: aplicar un filtro no cierra el
// panel) y `loaded` indica que ya llegaron los datos. Ver lib/listDetail.ts.
export function useListDetail(listKey: string, ids: readonly string[], loaded: boolean) {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const split = useSyncExternalStore(subscribeSplit, splitNow, () => false)
  const selectedId = split && loaded ? pickSelected(ids, params.get(DETAIL_PARAM)) : null
  const trigger = useRef<HTMLElement | null>(null)
  // El primer clic agrega una entrada al historial (Atrás cierra el panel); pasar de una fila a otra la reemplaza.
  const pushed = useRef(false)

  const open = useCallback(
    (id: string, from: HTMLElement | null) => {
      trigger.current = from
      const replace = selectedId !== null
      if (!replace) pushed.current = true
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous)
          next.set(DETAIL_PARAM, id)
          return next
        },
        { replace },
      )
    },
    [selectedId, setParams],
  )

  const close = useCallback(() => {
    if (pushed.current) {
      pushed.current = false
      navigate(-1)
    } else {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous)
          next.delete(DETAIL_PARAM)
          return next
        },
        { replace: true },
      )
    }
    const row = trigger.current
    window.setTimeout(() => row?.focus({ preventScroll: true }), 0)
  }, [navigate, setParams])

  // Al volver de la ficha completa (o al abrir una dirección con ?ver=) la fila de origen queda a la vista y con el foco.
  const startId = useRef(selectedId)
  startId.current = selectedId
  useEffect(() => {
    if (!loaded) return
    const id = takeReturn(listKey) ?? startId.current
    if (!id) return
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-list-item]')).find((el) => el.getAttribute('data-list-item') === id)
    if (!row) return
    row.scrollIntoView({ block: 'center' })
    if (!split) row.focus({ preventScroll: true })
    // solo cuando termina de cargar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, listKey])

  const rowProps = useCallback(
    (id: string) => ({
      'data-list-item': id,
      'aria-current': selectedId === id ? ('true' as const) : undefined,
      onClick: (event: MouseEvent<HTMLElement>) => {
        if (split && isPlainPrimaryClick(event)) {
          event.preventDefault()
          open(id, event.currentTarget)
        } else {
          rememberReturn(listKey, id)
        }
      },
    }),
    [listKey, open, selectedId, split],
  )

  return { split, selectedId, rowProps, close }
}
