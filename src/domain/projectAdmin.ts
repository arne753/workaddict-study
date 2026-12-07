import { defaultAssignments, type ProjectAccess } from './study'
import { PROJECT_COLORS, type Project, type StudyAssignments, type Workspace } from './types'

export const directionGroups = {
  IR: 'Burgerlijken', THK: 'Tandheelkundigen', HW: 'Handelaars', KRW: 'Kinesisten',
  II: 'Industriëlen', CR: 'Criminologen',
} as const
export type DirectionCode = keyof typeof directionGroups
export const directionCodes = Object.keys(directionGroups) as DirectionCode[]
const nameKey = (name: string) => name.trim().normalize('NFKC').toLowerCase()
const groupKey = (name: string) => nameKey(name).normalize('NFD').replace(/\p{M}/gu, '')

function edges(name: string) {
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? []
  return [...new Set([words[0], words.at(-1)].filter((word): word is string => word !== undefined))]
}

export function projectCodes(name: string) {
  return [...new Set(edges(name).map((word) => word.toUpperCase()))]
}

export function suggestedCodes(projects: readonly Project[]) {
  const counts = new Map<string, number>()
  for (const project of projects) {
    for (const code of edges(project.name)) {
      if (/^[A-Z]{2,5}$/.test(code) && !directionCodes.some((known) => known === code)) {
        counts.set(code, (counts.get(code) ?? 0) + 1)
      }
    }
  }
  return [...counts].filter(([, count]) => count >= 2).map(([code]) => code).sort()
}

export function detectDirection(name: string, groups: StudyAssignments['groups']) {
  const matches = projectCodes(name).filter((code): code is DirectionCode => directionCodes.some((known) => known === code))
  if (matches.length !== 1) return { matches, groupId: undefined, issue: matches.length ? 'ambiguous' : 'noCode' } as const
  const matching = groups.filter((group) => groupKey(group.name) === groupKey(directionGroups[matches[0]!]))
  return { matches, groupId: matching.length === 1 ? matching[0]!.id : undefined,
    issue: matching.length === 1 ? undefined : matching.length ? 'ambiguousGroup' : 'missingGroup' } as const
}

export type ProjectAudience = { shared: boolean; groupIds: string[]; direct: string[] }
const emptyAudience: ProjectAudience = { shared: false, groupIds: [], direct: [] }

export function projectAudiences(study: StudyAssignments) {
  const index = new Map<string, ProjectAudience>()
  function audience(id: string) {
    const current = index.get(id) ?? { shared: false, groupIds: [], direct: [] }
    index.set(id, current)
    return current
  }
  for (const id of study.sharedProjectIds) audience(id).shared = true
  for (const group of study.groups) for (const id of new Set(group.projectIds)) audience(id).groupIds.push(group.id)
  for (const grant of study.direct) for (const id of new Set(grant.projectIds)) audience(id).direct.push(grant.login)
  return (id: string) => index.get(id) ?? emptyAudience
}

export const NO_DIRECTION = 'none'
export const defaultProjectFilters = {
  search: '', searchMode: 'name', codes: [], group: '', status: 'all', access: 'all',
} as const satisfies ProjectFilters
export type ProjectFilters = {
  search: string
  searchMode: 'name' | 'prefix' | 'suffix'
  codes: readonly string[]
  group: string
  status: 'all' | 'active' | 'archived'
  access: 'all' | 'shared' | 'exclusive' | 'individual' | 'unassigned'
}

export function matchesProject(project: Project, audience: ProjectAudience, filters: ProjectFilters) {
  if (filters.status !== 'all' && project.archived !== (filters.status === 'archived')) return false
  if (filters.group && !audience.groupIds.includes(filters.group)) return false
  if (filters.access !== 'all') {
    const mode = audience.shared ? 'shared' : audience.direct.length ? 'individual' : audience.groupIds.length ? 'exclusive' : 'unassigned'
    if (mode !== filters.access) return false
  }
  if (filters.codes.length) {
    const codes = projectCodes(project.name)
    if (!filters.codes.some((code) => code === NO_DIRECTION
      ? !codes.some((candidate) => directionCodes.some((known) => known === candidate))
      : codes.includes(code))) return false
  }
  const name = nameKey(project.name), search = nameKey(filters.search)
  if (filters.searchMode === 'prefix') return name.startsWith(search)
  if (filters.searchMode === 'suffix') return name.endsWith(search)
  return name.includes(search)
}

export type ProjectOperation =
  | { type: 'color'; color: string }
  | { type: 'find' | 'addPrefix' | 'addSuffix' | 'removePrefix' | 'removeSuffix' | 'replacePrefix' | 'replaceSuffix'; text: string; replacement: string }
  | { type: 'archive' | 'unarchive' }
  | { type: 'addGroups' | 'removeGroups' | 'replaceGroups' | 'exclusive'; groupIds: string[] }
  | { type: 'shared' | 'auto' }
export type DraftProject = { id: string; name: string; color: string; access: ProjectAccess | null }
export type ProjectIssue = 'invalidName' | 'duplicate' | 'invalidColor' | 'missingAccess' | 'invalidGroup' | 'missingProject' | 'missingText'
export type ProjectPreviewRow = {
  id: string
  before?: Project
  after: Project
  beforeAccess?: ProjectAudience
  afterAccess: ProjectAudience
  issue?: ProjectIssue
  skipped?: NonNullable<ReturnType<typeof detectDirection>['issue']>
}
export type ProjectPlan = {
  rows: ProjectPreviewRow[]
  changed: number
  issue?: ProjectIssue
  valid: boolean
  key: string
  workspace: Workspace
}

export function validProjectName(name: string) {
  return name.trim().length > 0 && name.trim().length <= 200 && !/\p{Cc}/u.test(name)
}

const validColor = (color: string) => /^#[0-9a-f]{6}$/i.test(color)
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function editName(name: string, operation: Extract<ProjectOperation, { text: string }>) {
  const text = operation.text.trim(), replacement = operation.replacement.trim()
  if (!text) return name
  if (operation.type === 'addPrefix') return `${text} ${name.trim()}`
  if (operation.type === 'addSuffix') return `${name.trim()} ${text}`
  const word = literal(text)
  if (operation.type === 'find') {
    const changed = name.replace(new RegExp(word, 'giu'), () => replacement)
    return changed === name ? name : changed.trim()
  }
  const prefix = operation.type === 'removePrefix' || operation.type === 'replacePrefix'
  const pattern = prefix ? `^${word}(?=$|[^\\p{L}\\p{N}])` : `(?<![\\p{L}\\p{N}])${word}$`
  const apply = operation.type === 'replacePrefix' || operation.type === 'replaceSuffix' ? replacement : ''
  const trimmed = name.trim()
  const changed = trimmed.replace(new RegExp(pattern, 'iu'), () => apply)
  return changed === trimmed ? name : changed.trim()
}

function replaceAudiences(study: StudyAssignments, rows: ProjectPreviewRow[]): StudyAssignments {
  const edited = new Map(rows.map((row) => [row.id, row.afterAccess]))
  const update = (ids: string[], includes: (access: ProjectAudience) => boolean) => {
    const next = ids.filter((id) => !edited.has(id) || includes(edited.get(id)!))
    const present = new Set(next)
    for (const [id, access] of edited) if (includes(access) && !present.has(id)) next.push(id)
    return next
  }
  return {
    ...study, sharedProjectIds: update(study.sharedProjectIds, (access) => access.shared),
    groups: study.groups.map((group) => ({ ...group, projectIds: update(group.projectIds, (access) => access.groupIds.includes(group.id)) })),
    direct: study.direct.map((grant) => ({ ...grant,
      projectIds: grant.projectIds.filter((id) => !edited.has(id) || edited.get(id)!.direct.includes(grant.login)),
    })),
  }
}

function finishPlan(ws: Workspace, study: StudyAssignments, rows: ProjectPreviewRow[], issue?: ProjectIssue, accessChanged = false): ProjectPlan {
  const edits = new Map(rows.filter((row) => !row.skipped).map((row) => [row.id, row]))
  const projects = [...ws.projects.map((project) => edits.get(project.id)?.after ?? project),
    ...rows.filter((row) => row.before === undefined).map((row) => row.after)]
  const names = new Map<string, number>()
  for (const project of projects) {
    const key = nameKey(project.name)
    names.set(key, (names.get(key) ?? 0) + 1)
  }
  for (const row of edits.values()) {
    if (row.before?.name === row.after.name || row.issue) continue
    if (!validProjectName(row.after.name)) row.issue = 'invalidName'
    else if ((names.get(nameKey(row.after.name)) ?? 0) > 1) row.issue = 'duplicate'
  }
  const relevant = (project: Project | undefined) => project && [project.name, project.color, project.archived]
  const changedRows = [...edits.values()].filter((row) => JSON.stringify([relevant(row.before), row.beforeAccess]) !==
    JSON.stringify([relevant(row.after), row.afterAccess]))
  const valid = !issue && changedRows.length > 0 && !rows.some((row) => row.issue)
  const groupName = new Map(study.groups.map(({ id, name }) => [id, name]))
  const key = JSON.stringify(rows.map((row) => [row.id, relevant(row.before), relevant(row.after), row.beforeAccess,
    row.afterAccess, row.skipped, [...(row.beforeAccess?.groupIds ?? []), ...row.afterAccess.groupIds].map((id) => groupName.get(id))]))
  return { rows, changed: changedRows.length, valid, issue, key, workspace: { ...ws, projects,
    ...(accessChanged ? { study: replaceAudiences(study, changedRows) } : {}),
  } }
}

export function planProjectEdit(ws: Workspace, ids: readonly string[], operation: ProjectOperation): ProjectPlan {
  const study = ws.study ?? defaultAssignments(ws)
  const byId = new Map(ws.projects.map((project) => [project.id, project]))
  const audience = projectAudiences(study)
  const groups = new Set(study.groups.map(({ id }) => id))
  const groupIds = 'groupIds' in operation ? [...new Set(operation.groupIds)] : []
  const issue = 'groupIds' in operation && (!groupIds.length || groupIds.some((id) => !groups.has(id))) ? 'invalidGroup' :
    'text' in operation && (!operation.text.trim() || (/^replace/.test(operation.type) && !operation.replacement.trim())) ? 'missingText' :
    operation.type === 'color' && !validColor(operation.color) ? 'invalidColor' :
    ids.some((id) => !byId.has(id)) ? 'missingProject' : undefined
  const rows: ProjectPreviewRow[] = []
  for (const id of new Set(ids)) {
    const before = byId.get(id)
    if (!before) continue
    const beforeAccess = audience(id)
    let after = before, afterAccess = beforeAccess
    let skipped: ProjectPreviewRow['skipped']
    if ('text' in operation) after = { ...before, name: editName(before.name, operation) }
    else switch (operation.type) {
      case 'color': after = { ...before, color: operation.color }; break
      case 'archive': case 'unarchive': after = { ...before, archived: operation.type === 'archive' }; break
      case 'addGroups': afterAccess = { ...beforeAccess, groupIds: [...new Set([...beforeAccess.groupIds, ...groupIds])] }; break
      case 'removeGroups': afterAccess = { ...beforeAccess, groupIds: beforeAccess.groupIds.filter((groupId) => !groupIds.includes(groupId)) }; break
      case 'replaceGroups': afterAccess = { ...beforeAccess, groupIds }; break
      case 'exclusive': afterAccess = { ...emptyAudience, groupIds }; break
      case 'shared': afterAccess = { ...emptyAudience, shared: true }; break
      case 'auto': {
        const detection = detectDirection(before.name, study.groups)
        skipped = detection.issue
        if (detection.groupId) afterAccess = { ...emptyAudience, groupIds: [detection.groupId] }
        break
      }
    }
    const afterGroups = new Set(afterAccess.groupIds)
    if (afterAccess !== beforeAccess) afterAccess = { ...afterAccess, groupIds: study.groups.map(({ id }) => id).filter((id) => afterGroups.has(id)) }
    const noAccess = afterAccess !== beforeAccess && !afterAccess.shared && !afterAccess.groupIds.length && !afterAccess.direct.length
    rows.push({ id, before, after, beforeAccess, afterAccess, skipped, issue: noAccess ? 'missingAccess' : undefined })
  }
  return finishPlan(ws, study, rows, issue, 'groupIds' in operation || operation.type === 'shared' || operation.type === 'auto')
}

export function planProjectCreation(ws: Workspace, drafts: DraftProject[]): ProjectPlan {
  const study = ws.study ?? defaultAssignments(ws)
  const groups = new Set(study.groups.map(({ id }) => id))
  const ids = new Set(ws.projects.map(({ id }) => id))
  const rows = drafts.map(({ id, name, color, access }): ProjectPreviewRow => {
    const groupIds = access?.mode === 'groups' ? [...new Set(access.groupIds)] : []
    const issue = ids.has(id) ? 'duplicate' : !validProjectName(name) ? 'invalidName' : !validColor(color) ? 'invalidColor' :
      !access || (access.mode === 'groups' && !groupIds.length) ? 'missingAccess' :
      groupIds.some((id) => !groups.has(id)) ? 'invalidGroup' : undefined
    ids.add(id)
    return { id, after: { id, name: name.trim(), color, archived: false },
      afterAccess: { ...emptyAudience, shared: access?.mode === 'shared', groupIds }, issue }
  })
  return finishPlan(ws, study, rows, undefined, true)
}

export function bulkProjectColors(ws: Workspace, count: number) {
  const used = new Set(ws.projects.map(({ color }) => color.toLowerCase()))
  const result: string[] = []
  let step = 0
  while (result.length < count) {
    const value = (step * 0x9e3779) & 0x3ffff
    const channel = (offset: number) => (32 + 3 * ((value >> offset) & 63)).toString(16).padStart(2, '0')
    const color = PROJECT_COLORS[step++] ?? `#${channel(12)}${channel(6)}${channel(0)}`
    if (!used.has(color)) result.push(color)
    used.add(color)
  }
  return result
}
