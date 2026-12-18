import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { AppShell } from '../components/layout/AppShell'
import { Icon } from '../components/ui/Icon'
import { EscuelaHeader } from '../components/EscuelaHeader'
import { fetchCourses } from '../lib/api/courses'
import type { Course } from '../types/database'
import { useAuth } from '../hooks/useAuth'
import { SkeletonList } from '../components/ui/SkeletonList'
import { describeSupabaseError } from '../lib/api/errors'

export function EscuelaPage() {
  const { isAdmin, hasRole } = useAuth()
  const canEdit = isAdmin || hasRole('director_escuela', 'instructor')
  const [courses, setCourses] = useState<Course[]>([])
  const [loading, setLoading] = useState(true)
  // Un fallo de red no es «no hay cursos»: se dice y se puede reintentar.
  const [loadError, setLoadError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    fetchCourses()
      .then((data) => active && setCourses(data))
      .catch((err) => active && setLoadError(describeSupabaseError(err, 'No pudimos cargar los cursos. Reintentá en unos segundos.')))
      .finally(() => active && setLoading(false))
    return () => {
      active = false
    }
  }, [attempt])

  return (
    <AppShell title="Escuela">
      <EscuelaHeader />
      <h1 className="page-title">Cursos</h1>
      <p className="page-subtitle">Cursos y capacitaciones de la Escuela Regional.</p>

      {loading && <SkeletonList label="Cargando cursos…" />}
      {!loading && loadError && (
        <div className="empty-state" role="alert">
          <p className="field-error u-mb-12">{loadError}</p>
          <button
            type="button"
            className="btn btn-outlined"
            onClick={() => {
              setLoadError(null)
              setLoading(true)
              setAttempt((n) => n + 1)
            }}
          >
            Reintentar
          </button>
        </div>
      )}
      {!loading && !loadError && courses.length === 0 && (
        <div className="empty-state empty-state-action">
          <span>Todavía no hay cursos cargados.</span>
          {canEdit && (
            <Link to="/escuela/nuevo" className="btn btn-primary">
              <Icon name="plus" size={16} />
              Cargar el primer curso
            </Link>
          )}
        </div>
      )}

      <div className="u-flex u-flex-col u-gap-16">
        {courses.map((course) => {
          const content = (
            <>
              <div className="u-text-xs u-text-muted u-fw-600" style={{ textTransform: 'uppercase' }}>
                {course.category}
              </div>
              <h3 style={{ margin: '4px 0 12px', fontSize: 15 }}>{course.title}</h3>
              <div className="u-flex u-wrap u-gap-8 u-text-xs u-text-secondary">
                {course.attendees_count != null && <span>{course.attendees_count} asistentes</span>}
                {course.hours != null && <span>{course.hours} hs cátedra</span>}
                {course.days != null && <span>{course.days} días</span>}
                {course.attendees_count == null && course.hours == null && course.days == null && (
                  <span style={{ fontStyle: 'italic' }}>Sin datos de asistentes, horas o duración cargados.</span>
                )}
              </div>
            </>
          )
          return canEdit ? (
            <Link key={course.id} to={`/escuela/${course.id}/editar`} className="card-solid" style={{ textDecoration: 'none', color: 'inherit', display: 'block' }}>
              {content}
            </Link>
          ) : (
            <div key={course.id} className="card-solid">
              {content}
            </div>
          )
        })}
      </div>

      {canEdit && (
        <Link
          to="/escuela/nuevo"
          className="btn btn-primary btn-icon fab"
          aria-label="Nuevo curso"
        >
          <Icon name="plus" size={20} />
          <span className="fab-label">Nuevo curso</span>
        </Link>
      )}
    </AppShell>
  )
}
