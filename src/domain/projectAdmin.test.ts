import { describe, expect, it } from 'vitest'
import {
  bulkProjectColors, defaultProjectFilters, detectDirection, matchesProject, NO_DIRECTION,
  planProjectCreation, planProjectEdit, projectAudiences, suggestedCodes, type ProjectOperation,
} from './projectAdmin'
import type { Project, Workspace } from './types'

const project = (id: string, name: string, archived = false): Project => ({ id, name, color: '#123456', archived, repos: ['demo/source'] })
const workspace: Workspace = {
  projects: [project('alpha', 'Analyse III ii  '), project('beta', 'II - Dynamica', true),
    project('gamma', 'CR Analysegroep II'), project('delta', 'Circuits'), project('epsilon', 'ABC Study'), project('zeta', 'Skills ABC')],
  tags: [], timeZone: 'Europe/Brussels',
  study: {
    sharedProjectIds: ['alpha', 'delta', 'epsilon', 'zeta'],
    groups: [{ id: 'group-ii', name: ' INDUSTRIELEN ', members: ['student'], projectIds: ['beta'] },
      { id: 'group-cr', name: 'Criminologen', members: ['peer'], projectIds: ['gamma'] }],
    direct: [{ login: 'peer', projectIds: ['alpha'] }],
  },
}
const audience = projectAudiences(workspace.study!)

describe('project filters and directions', () => {
  it('combines code, status, group, access and prefix/suffix search without matching partial codes', () => {
    const filter = (patch: Partial<Parameters<typeof matchesProject>[2]>) => workspace.projects
      .filter((item) => matchesProject(item, audience(item.id), { ...defaultProjectFilters, ...patch })).map(({ id }) => id)
    expect(filter({ codes: ['II', 'CR'], status: 'all' })).toEqual(['alpha', 'beta', 'gamma'])
    expect(filter({ codes: ['II'], status: 'archived', group: 'group-ii', access: 'exclusive', searchMode: 'prefix', search: 'ii -' })).toEqual(['beta'])
    expect(filter({ codes: ['II'], access: 'shared', searchMode: 'suffix', search: ' ii ' })).toEqual(['alpha'])
    expect(filter({ codes: [NO_DIRECTION] })).toEqual(['delta', 'epsilon', 'zeta'])
    expect(filter({ codes: ['ABC'] })).toEqual(['epsilon', 'zeta'])
    expect(filter({ codes: ['IR'] })).toEqual([])
    expect(suggestedCodes(workspace.projects)).toEqual(['ABC'])
  })
  it('maps complete edges case-insensitively and rejects ambiguity and missing groups', () => {
    expect(detectDirection('ii Analyse III II ', workspace.study!.groups)).toMatchObject({ matches: ['II'], groupId: 'group-ii' })
    expect(detectDirection('CR Analyse II', workspace.study!.groups)).toMatchObject({ issue: 'ambiguous' })
    expect(detectDirection('Project THK', workspace.study!.groups)).toMatchObject({ issue: 'missingGroup' })
    expect(detectDirection('Study', workspace.study!.groups)).toMatchObject({ issue: 'noCode' })
    expect(detectDirection('Subject II', [...workspace.study!.groups, { id: 'other', name: 'Industriëlen', members: [], projectIds: [] }]))
      .toMatchObject({ issue: 'ambiguousGroup' })
  })
})

describe('workspace batch plans', () => {
  it.each<[ProjectOperation, string]>([
    [{ type: 'find', text: 'ANALYSE', replacement: 'Maths $1' }, 'Maths $1 III ii'],
    [{ type: 'addPrefix', text: 'Advanced', replacement: '' }, 'Advanced Analyse III ii'],
    [{ type: 'addSuffix', text: '2026', replacement: '' }, 'Analyse III ii 2026'],
    [{ type: 'removePrefix', text: 'Analyse', replacement: '' }, 'III ii'],
    [{ type: 'removeSuffix', text: 'II', replacement: '' }, 'Analyse III'],
    [{ type: 'replacePrefix', text: 'analyse', replacement: 'Methods' }, 'Methods III ii'],
    [{ type: 'replaceSuffix', text: 'II', replacement: 'KRW' }, 'Analyse III KRW'],
  ])('plans literal rename operations without changing IDs or metadata (%j)', (operation, name) => {
    const plan = planProjectEdit(workspace, ['alpha'], operation)
    expect(plan).toMatchObject({ valid: true, changed: 1 })
    expect(plan.workspace.projects[0]).toEqual({ ...workspace.projects[0], name })
    expect(plan.workspace.study).toBe(workspace.study)
  })
  it('validates collisions, handles archiving and color, and scopes its concurrency key', () => {
    const duplicate = planProjectEdit(workspace, ['alpha'], { type: 'find', text: 'Analyse III ii', replacement: 'CIRCUITS' })
    expect(duplicate).toMatchObject({ valid: false, rows: [{ issue: 'duplicate' }] })
    const archive = { type: 'archive' } as const
    const reviewed = planProjectEdit(workspace, ['alpha'], archive)
    expect(reviewed.workspace.projects[0]).toEqual({ ...workspace.projects[0], archived: true })
    expect(reviewed.workspace.study).toBe(workspace.study)
    const changed = { ...workspace, projects: [{ ...workspace.projects[0]!, name: 'New name II' }, ...workspace.projects.slice(1)] }
    expect(planProjectEdit(changed, ['alpha'], archive).key).not.toBe(reviewed.key)
    expect(planProjectEdit({ ...workspace, projects: [...workspace.projects, project('other', 'Other')] }, ['alpha'], archive).key).toBe(reviewed.key)
    expect(planProjectEdit(workspace, ['alpha', 'beta'], { type: 'color', color: '#bf8212' }).workspace.projects.slice(0, 2).map(({ color }) => color))
      .toEqual(['#bf8212', '#bf8212'])
    expect(planProjectEdit(reviewed.workspace, ['alpha'], { type: 'unarchive' }).workspace).toEqual(workspace)
  })
  it('distinguishes add, remove, replace, exclusive and shared grants', () => {
    const apply = (input: Workspace, id: string, action: ProjectOperation) => planProjectEdit(input, [id], action)
    const added = apply(workspace, 'alpha', { type: 'addGroups', groupIds: ['group-ii', 'group-cr'] }).workspace
    const after = (space: Workspace, id: string) => projectAudiences(space.study!)(id)
    expect(after(added, 'alpha')).toEqual({ shared: true, groupIds: ['group-ii', 'group-cr'], direct: ['peer'] })
    const removed = apply(added, 'alpha', { type: 'removeGroups', groupIds: ['group-ii'] }).workspace
    expect(after(removed, 'alpha')).toEqual({ shared: true, groupIds: ['group-cr'], direct: ['peer'] })
    const replaced = apply(added, 'alpha', { type: 'replaceGroups', groupIds: ['group-ii'] }).workspace
    expect(after(replaced, 'alpha')).toEqual({ shared: true, groupIds: ['group-ii'], direct: ['peer'] })
    const exclusive = apply(added, 'alpha', { type: 'exclusive', groupIds: ['group-ii'] }).workspace
    expect(after(exclusive, 'alpha')).toEqual({ shared: false, groupIds: ['group-ii'], direct: [] })
    expect(after(apply(exclusive, 'alpha', { type: 'shared' }).workspace, 'alpha')).toEqual({ shared: true, groupIds: [], direct: [] })
    expect(apply(exclusive, 'alpha', { type: 'removeGroups', groupIds: ['group-ii'] })).toMatchObject({ valid: false, rows: [{ issue: 'missingAccess' }] })
    expect(apply(added, 'alpha', { type: 'addGroups', groupIds: ['missing'] }).valid).toBe(false)
  })
  it('auto-assigns only unambiguous rows and validates creation without overwrites', () => {
    const automatic = planProjectEdit(workspace, ['alpha', 'gamma', 'delta'], { type: 'auto' })
    expect(automatic).toMatchObject({ changed: 1, rows: [{ id: 'alpha' }, { skipped: 'ambiguous' }, { skipped: 'noCode' }] })
    const fresh = { id: 'new', name: 'Matrix algebra II', color: '#2468af', access: { mode: 'groups', groupIds: ['group-ii'] } } as const
    const row = { ...fresh, access: { ...fresh.access, groupIds: [...fresh.access.groupIds] } }
    const creation = planProjectCreation(workspace, [row])
    expect(creation).toMatchObject({ valid: true, changed: 1 })
    expect(creation.workspace.study?.groups[0]?.projectIds).toContain(row.id)
    expect(planProjectCreation(workspace, [row, { ...row, id: 'other', name: '  matrix algebra ii  ' }]).rows.map(({ issue }) => issue)).toEqual(['duplicate', 'duplicate'])
    expect(planProjectCreation(workspace, [{ ...row, name: '  CIRCUITS  ' }]).rows[0]?.issue).toBe('duplicate')
    expect(planProjectCreation(workspace, [{ ...row, name: '' }]).rows[0]?.issue).toBe('invalidName')
    expect(planProjectCreation(workspace, [{ ...row, access: null }]).rows[0]?.issue).toBe('missingAccess')
    const palette = bulkProjectColors(workspace, 80)
    expect(new Set(palette).size).toBe(80)
    expect(palette.every((color) => /^#[0-9a-f]{6}$/i.test(color))).toBe(true)
  })
})
