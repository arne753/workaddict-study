import { ROLES, type Access, type Role } from './types'

export type Action =
  | 'editOthersEntries'
  | 'manageWorkspace'
  | 'import'
  | 'reassignEntries'
  | 'shiftEntries'
  | 'setTeamTimeZone'
  | 'setAiMarking'
  | 'viewLiveActivity'
  | 'stopOthersTimer'
  | 'filterByMember'
  | 'assignRoles'
  | 'deleteProjects'

export const STUDY_ROLES = ['worker', 'leader'] as const
type StudyRole = (typeof STUDY_ROLES)[number]

const MIN_ROLE: Record<Exclude<Action, 'assignRoles' | 'deleteProjects'>, StudyRole> = {
  editOthersEntries: 'leader',
  manageWorkspace: 'leader',
  import: 'leader',
  reassignEntries: 'leader',
  shiftEntries: 'leader',
  setTeamTimeZone: 'leader',
  setAiMarking: 'leader',
  viewLiveActivity: 'worker',
  stopOthersTimer: 'leader',
  filterByMember: 'worker',
}

export function isRole(value: unknown): value is Role {
  return (ROLES as readonly unknown[]).includes(value)
}

/** Reads `roles.json` content defensively: unknown values are dropped (→ worker). */
export function parseRoles(raw: unknown): Record<string, Role> {
  const roles: Record<string, Role> = {}
  const map = (raw as { roles?: unknown } | null)?.roles
  if (!map || typeof map !== 'object') return roles
  for (const [login, role] of Object.entries(map)) {
    if (isRole(role)) roles[login] = role
  }
  return roles
}

export function effectiveRole(login: string, roles: Record<string, Role>, owners: ReadonlySet<string>): StudyRole {
  return owners.has(login) || roles[login] === 'leader' ? 'leader' : 'worker'
}

export function accessFor(login: string, roles: Record<string, Role>, owners: ReadonlySet<string>): Access {
  return { login, role: effectiveRole(login, roles, owners), owner: owners.has(login) }
}

/** Whether `access` allows `action`. Assigning roles is reserved for owners, not a role. */
export function can(access: Access, action: Action): boolean {
  if (action === 'assignRoles' || action === 'deleteProjects') return access.owner
  return MIN_ROLE[action] === 'worker' || (MIN_ROLE[action] === 'leader' && access.role === 'leader')
}
