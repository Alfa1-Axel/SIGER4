import type { AlertEvent } from '../../lib/api/regionalAlerts'
import { eventLabel, formatDateTime } from '../../lib/regionalAlerts'

// Línea de tiempo de la convocatoria: qué pasó, en qué cuartel, quién y a qué hora (hora del servidor). Solo lectura: la historia
// no se edita ni se borra desde ningún lugar de la aplicación.
export function AlertTimeline({ events, newestFirst = true }: { events: AlertEvent[]; newestFirst?: boolean }) {
  if (events.length === 0) return <p className="ra-muted">Todavía no hay movimientos.</p>
  const ordered = newestFirst ? [...events].reverse() : events
  return (
    <ol className="ra-timeline">
      {ordered.map((event, index) => (
        <li key={event.id ?? `${event.created_at}-${index}`}>
          <time dateTime={event.created_at}>{formatDateTime(event.created_at)}</time>
          <span className="ra-timeline-what">
            <strong>{eventLabel(event)}</strong>
            {event.station_name ? ` · ${event.station_name}` : ''}
          </span>
          <span className="ra-muted">
            {event.actor_name ? `Por ${event.actor_name}` : 'Automático'}
            {event.detail ? ` · ${event.detail}` : ''}
          </span>
        </li>
      ))}
    </ol>
  )
}
