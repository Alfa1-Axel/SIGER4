import { Fragment, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AppShell } from '../components/layout/AppShell'
import { Icon } from '../components/ui/Icon'
import { fetchProfiles } from '../lib/api/users'
import type { Profile } from '../types/database'
import { useAuth } from '../hooks/useAuth'
import { describeSupabaseError } from '../lib/api/errors'
import { SkeletonList } from '../components/ui/SkeletonList'
import { DetailPanel } from '../components/ui/DetailPanel'
import { useListDetail } from '../hooks/useListDetail'

// jefe_cuerpo_activo entra a esta misma pantalla (ver UserManagerRoute), pero
// solo puede ver/gestionar usuarios de su propio cuartel: el listado se
// filtra client-side a profile.station_id === su station_id. Esto es
// conveniencia de UI, no el límite de seguridad real — admin-update-user
// (Edge Function) valida station_id server-side en cada edición.
// Vista rápida de una cuenta: lo que la lista ya trajo. Los roles, los alcances y la edición están en la ficha.
function ProfilePanel({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const facts: Array<[string, ReactNode]> = [['Correo', <a key="mail" href={`mailto:${profile.email}`}>{profile.email}</a>]]
  if (profile.rank) facts.push(['Jerarquía', profile.rank])
  if (profile.position) facts.push(['Cargo', profile.position])
  if (profile.phone) facts.push(['Teléfono', <a key="tel" href={`tel:${profile.phone}`}>{profile.phone}</a>])
  return (
    <DetailPanel title={profile.full_name} subtitle={profile.is_active ? 'Cuenta activa' : 'Cuenta inactiva'} fullHref={`/usuarios/${profile.id}`} fullLabel="Abrir la ficha y editar" onClose={onClose}>
      {(!profile.auth_user_id || !profile.is_active) && (
        <div className="u-flex u-gap-6 u-wrap">
          {!profile.auth_user_id && <span className="badge badge-warning">Pendiente de activación</span>}
          {!profile.is_active && <span className="badge badge-danger">Inactivo</span>}
        </div>
      )}
      <dl className="detail-facts">
        {facts.map(([label, value]) => (
          <Fragment key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </Fragment>
        ))}
      </dl>
    </DetailPanel>
  )
}

export function UsuariosPage() {
  const { isAdmin, hasRole, profile: currentProfile } = useAuth()
  const isJefeCuerpoActivo = !isAdmin && hasRole('jefe_cuerpo_activo')

  const [profiles, setProfiles] = useState<Profile[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    fetchProfiles()
      .then((data) => active && setProfiles(data))
      .catch((err) => active && setError(describeSupabaseError(err, 'No pudimos cargar los usuarios. Reintentá en unos segundos.')))
      .finally(() => active && setLoading(false))
    return () => {
      active = false
    }
  }, [])

  const stationScoped = useMemo(() => {
    if (!isJefeCuerpoActivo) return profiles
    return profiles.filter((p) => p.station_id === currentProfile?.station_id)
  }, [profiles, isJefeCuerpoActivo, currentProfile?.station_id])

  const filtered = useMemo(() => {
    if (!query) return stationScoped
    const q = query.toLowerCase()
    return stationScoped.filter((p) => p.full_name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q))
  }, [stationScoped, query])

  const detail = useListDetail('usuarios', useMemo(() => stationScoped.map((p) => p.id), [stationScoped]), !loading)
  const selectedProfile = detail.selectedId ? stationScoped.find((p) => p.id === detail.selectedId) : undefined

  return (
    <AppShell title="Usuarios">
      <h1 className="page-title">Usuarios</h1>
      <p className="page-subtitle">
        {isJefeCuerpoActivo ? 'Usuarios de tu cuartel. Tocá uno para editar sus datos o su contraseña.' : 'Cuentas del sistema con sus roles y alcances. Tocá una para editarla.'}
      </p>

      <div className="search-input u-mb-20">
        <Icon name="search" size={16} />
        <input
          placeholder="Buscar por nombre o email…"
          aria-label="Buscar usuarios por nombre o email"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {error && (
        <div className="alert alert-danger" role="alert">{error}</div>
      )}

      {loading && <SkeletonList label="Cargando usuarios…" />}
      {!loading && filtered.length === 0 && <div className="empty-state">No encontramos usuarios con esa búsqueda. Probá con otro nombre o email.</div>}

      <div className={`split-layout${selectedProfile ? ' has-panel' : ''}`}>
      <div className="card row-list u-min-w-0">
        {filtered.map((profile) => (
          <Link
            key={profile.id}
            to={`/usuarios/${profile.id}`}
            className="row-item"
            {...detail.rowProps(profile.id)}
          >
            <div className="u-min-w-0">
              <div className="u-fw-600 u-text-md u-wrap-anywhere">{profile.full_name}</div>
              <div className="u-text-xs u-text-secondary u-wrap-anywhere">{profile.email}</div>
            </div>
            <div className="u-flex u-items-center u-gap-8 u-shrink-0">
              {!profile.auth_user_id && <span className="badge badge-warning">Pendiente de activación</span>}
              {!profile.is_active && <span className="badge badge-danger">Inactivo</span>}
              <Icon name="chevronRight" size={18} />
            </div>
          </Link>
        ))}
      </div>
      {selectedProfile && <ProfilePanel profile={selectedProfile} onClose={detail.close} />}
      </div>

      <Link
        to="/usuarios/nuevo"
        className="btn btn-primary btn-icon fab"
        aria-label="Nuevo usuario"
      >
        <Icon name="plus" size={20} />
          <span className="fab-label">Nuevo usuario</span>
      </Link>
    </AppShell>
  )
}
