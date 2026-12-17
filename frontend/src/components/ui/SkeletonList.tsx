interface SkeletonListProps {
  /** Texto que lee el lector de pantalla ("Cargando cuarteles…"). Se ve solo para quien no ve las barras. */
  label: string
  /** Cantidad de filas de relleno. */
  rows?: number
}

/**
 * Relleno con la forma de una lista mientras llegan los datos: el contenido no salta cuando aparece la lista real y no se
 * muestra un círculo girando sobre una pantalla vacía. No inventa datos ni porcentajes. Aparece después de un instante
 * (150 ms, en CSS) para que una carga rápida no deje un parpadeo.
 */
export function SkeletonList({ label, rows = 4 }: SkeletonListProps) {
  return (
    <div className="skeleton-list" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <div className="skeleton-rows" aria-hidden="true">
        {Array.from({ length: rows }, (_, index) => (
          <div className="skeleton-row" key={index}>
            <span className="skeleton skeleton-line skeleton-line-title" />
            <span className="skeleton skeleton-line skeleton-line-meta" />
          </div>
        ))}
      </div>
    </div>
  )
}
