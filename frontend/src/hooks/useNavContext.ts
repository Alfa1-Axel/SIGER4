import { NAV_ITEMS, isNavItemVisible } from '../components/layout/navigation'
import type { NavContext, NavItem } from '../components/layout/navigation'
import { useAuth } from './useAuth'
import { useRegionalAlerts } from './useRegionalAlerts'

// Lo que necesitan el menú lateral y la barra inferior para saber qué mostrarle a cada persona: el contexto de permisos y los ítems
// visibles. La visibilidad es solo comodidad: cada ruta tiene su guarda y la base su RLS.
export function useNavContext(): { navContext: NavContext; visibleItems: NavItem[] } {
  const { isAdmin, isSuperAdmin, isDepartmentOnly, hasRole, coordinatedDepartmentIds, memberDepartmentIds } = useAuth()
  const { access } = useRegionalAlerts()
  const departmentCount = new Set([...coordinatedDepartmentIds, ...memberDepartmentIds]).size
  const navContext: NavContext = { isAdmin, isSuperAdmin, hasRole, hasDepartments: departmentCount > 0, departmentCount, departmentOnly: isDepartmentOnly, alertsAccess: access.has_access }
  return { navContext, visibleItems: NAV_ITEMS.filter((item) => isNavItemVisible(item, navContext)) }
}
