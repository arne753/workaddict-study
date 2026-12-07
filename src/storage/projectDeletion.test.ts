import { buildTeamRows } from '../domain/teamNow'
import { planProjectEdit } from '../domain/projectAdmin'
import { availableProjects } from '../domain/study'
import { durationMs } from '../domain/time'
import type { TimeEntry } from '../domain/types'
import { FakeGitHub } from './github/fakeGitHub'
import { createGitHubAdapter } from './github/githubAdapter'
import { createMemoryAdapter, MemoryFileStore } from './memoryStore'
import { StorageError } from './errors'

const alice = { login: 'alice', avatarUrl: null }
const bob = { login: 'bob', avatarUrl: null }
const carol = { login: 'carol', avatarUrl: null }
const entry = (id: string, login: string, start: string, end: string, projectId: string): TimeEntry => ({
  id, login, start, end, projectId, description: `Synthetic ${id}`, tagIds: [], createdAt: start, updatedAt: end,
})
const removeJanuary = entry('january', 'alice', '2026-01-03T08:00:00Z', '2026-01-03T10:00:00Z', 'discard')
const removeMarch = entry('march', 'bob', '2026-03-04T15:00:00Z', '2026-03-04T16:00:00Z', 'discard')
const keep = { ...entry('keep', 'bob', '2026-03-05T10:00:00Z', '2026-03-05T10:45:00Z', 'other'), legacy: true }
const retainedTimer = { id: 'keep-timer', login: 'carol', start: '2026-03-05T09:00:00Z', projectId: 'other', description: 'Unrelated timer', tagIds: [] }
const fixture = () => ({
  'tracker.json': { schemaVersion: 1, createdAt: '2026-01-01T00:00:00Z' },
  'workspace.json': {
    projects: [{ id: 'discard', name: 'Synthetic methods II', color: '#334455', archived: false },
      { id: 'other', name: 'Synthetic history', color: '#aa44aa', archived: false, extra: 'preserve' }],
    tags: [], settingsExtra: { untouched: true },
    study: { extra: 'preserve', sharedProjectIds: ['discard', 'other'],
      groups: [{ id: 'study', name: 'Study', members: ['bob'], projectIds: ['discard', 'other'], extra: 'keep' }],
      direct: [{ login: 'bob', projectIds: ['discard', 'other'], extra: 'keep' }] },
  },
  'roles.json': { roles: { bob: 'leader' } },
  'entries/alice/2026-01.json': [removeJanuary],
  'entries/bob/2026-03.json': [removeMarch, keep],
  'timers/carol.json': retainedTimer,
  'preferences/alice.json': { favoriteProjectIds: ['discard', 'other'], extra: 'preserve' },
  'preferences/bob.json': { favoriteProjectIds: ['discard'], mode: 'preserve' },
  'unrelated/legacy.json': { arbitrary: 'file' },
})

function setup() {
  const store = new MemoryFileStore(fixture())
  const config = { store, admins: ['alice'], collaborators: [alice, bob, carol] }
  return { store, admin: createMemoryAdapter(alice, config), leader: createMemoryAdapter(bob, config), worker: createMemoryAdapter(carol, config) }
}

it('previews every affected month and member, removes only selected data, recalculates totals and restores its verified snapshot', async () => {
  const { store, admin } = setup()
  const before = store.dump()
  const initial = await admin.listAllEntries()
  expect(initial.reduce((sum, item) => sum + durationMs(item.start, item.end), 0)).toBe(225 * 60_000)
  const preview = await admin.previewProjectDeletion(['discard', 'discard'])
  expect(preview).toMatchObject({ projects: [{ id: 'discard' }], entryCount: 2, sessionCount: 2, memberCount: 2, durationMs: 180 * 60_000,
    dateRange: { first: new Date(removeJanuary.start).toISOString(), last: new Date(removeMarch.end).toISOString() }, timers: [], isolated: true })
  expect(await admin.deleteProjects(preview.id)).toEqual(['discard'])
  expect(await admin.listAllEntries()).toEqual([keep])
  expect((await admin.exportBackup()).entries).toEqual([keep])
  expect(await admin.getProjectFavorites()).toEqual(['other'])
  const all = { from: new Date('2026-01-01T00:00:00Z'), to: new Date('2026-03-10T00:00:00Z') }
  const rows = buildTeamRows({ entries: await admin.listEntries(all), timers: [], members: [alice, bob, carol], range: all, now: all.to })
  expect(rows[0]?.projectMs).toEqual(new Map([['other', 45 * 60_000]]))
  expect(rows.reduce((sum, row) => sum + row.periodMs, 0)).toBe(45 * 60_000)
  expect(await admin.listTimers()).toEqual([retainedTimer])
  const after = store.dump()
  expect(after['workspace.json']).toMatchObject({ projects: [fixture()['workspace.json'].projects[1]], settingsExtra: { untouched: true },
    study: { extra: 'preserve', sharedProjectIds: ['other'], groups: [{ projectIds: ['other'], extra: 'keep' }], direct: [{ projectIds: ['other'], extra: 'keep' }] } })
  expect(after['preferences/bob.json']).toEqual({ favoriteProjectIds: [], mode: 'preserve' })
  expect(after['unrelated/legacy.json']).toEqual(before['unrelated/legacy.json'])
  store.restoreProjectDeletionBackup()
  expect(store.dump()).toEqual(before)
  expect(await admin.listAllEntries()).toEqual(initial)
})

it('blocks affected running timers and stale or corrupt previews without writes', async () => {
  const { store, admin } = setup()
  const preview = await admin.previewProjectDeletion(['discard'])
  const active = { ...retainedTimer, projectId: 'discard' }
  await store.write('timers/carol.json', () => active)
  const after = store.dump()
  await expect(admin.deleteProjects(preview.id)).rejects.toMatchObject({ kind: 'conflict' })
  const running = await admin.previewProjectDeletion(['discard'])
  expect(running.timers).toEqual([{ login: 'carol', projectId: 'discard', start: active.start }])
  await expect(admin.deleteProjects(running.id)).rejects.toMatchObject({ kind: 'invalid' })
  expect(store.dump()).toEqual(after)
  await store.write('timers/carol.json', () => retainedTimer)
  await store.write('entries/bob/2026-03.json', () => [keep, { ...removeMarch, end: '?' }])
  await expect(admin.previewProjectDeletion(['discard'])).rejects.toMatchObject({ kind: 'corruptData' })
  expect(await admin.getProjectFavorites()).toEqual(['discard', 'other'])
})

it('rejects a superseded preview without consuming the current one and commits a double request only once', async () => {
  const { store, admin } = setup()
  const read = store.read.bind(store)
  let release = () => {}
  let entered = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  const started = new Promise<void>((resolve) => { entered = resolve })
  let holdFirst = true
  vi.spyOn(store, 'read').mockImplementation(async (path) => {
    if (path === 'workspace.json' && holdFirst) {
      holdFirst = false
      entered()
      await held
    }
    return read(path)
  })
  const first = admin.previewProjectDeletion(['discard'])
  await started
  const current = await admin.previewProjectDeletion(['discard'])
  release()
  await expect(admin.deleteProjects((await first).id)).rejects.toMatchObject({ kind: 'conflict' })
  const commit = vi.spyOn(store, 'commitIsolatedProjectDeletion')
  const results = await Promise.allSettled([admin.deleteProjects(current.id), admin.deleteProjects(current.id)])
  expect(results.filter(({ status }) => status === 'fulfilled')).toEqual([{ status: 'fulfilled', value: ['discard'] }])
  expect(results.find((result) => result.status === 'rejected')?.reason).toMatchObject({ kind: 'conflict' })
  expect(commit).toHaveBeenCalledTimes(1)
})

it('fences stale project references, including from an in-flight batch, without blocking unrelated writes', async () => {
  const { store, admin } = setup()
  const before = store.dump()
  const preview = await admin.previewProjectDeletion(['discard'])
  let release = () => {}
  let entered = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  const started = new Promise<void>((resolve) => { entered = resolve })
  const inFlight = store.writeMany(new Map<string, unknown>([
    ['unrelated/new.json', { keep: true }],
    ['entries/bob/2026-09.json', [{ ...removeMarch, id: 'stale-entry' }]],
  ]), 'stale demo batch', async () => { entered(); await held })
  await started
  await admin.deleteProjects(preview.id)
  release()
  await expect(inFlight).rejects.toMatchObject({ kind: 'projectNotAssigned' })
  const remaining = store.dump()
  expect(remaining['unrelated/new.json']).toBeUndefined()
  expect(remaining['entries/bob/2026-09.json']).toBeUndefined()
  const workspace = await admin.getWorkspace()
  const staleWrites = new Map<string, unknown>([
    ['timers/carol.json', { ...retainedTimer, projectId: 'discard' }],
    ['preferences/bob.json', { favoriteProjectIds: ['discard'] }],
    ['workspace.json', { ...workspace, study: fixture()['workspace.json'].study }],
  ])
  for (const [path, value] of staleWrites) {
    await expect(store.write(path, () => value)).rejects.toMatchObject({ kind: 'projectNotAssigned' })
  }
  await expect(store.write('workspace.json', () => before['workspace.json'])).rejects.toMatchObject({ kind: 'projectNotAssigned' })
  expect(store.dump()).toEqual(remaining)
  store.restoreProjectDeletionBackup()
  expect(store.dump()).toEqual(before)
  const secondPreview = await admin.previewProjectDeletion(['discard'])
  await admin.deleteProjects(secondPreview.id)
  await expect(store.write('entries/bob/2026-03.json', () => [keep, { ...keep, id: 'new', description: 'discard' }])).resolves.toHaveLength(2)
})

it('requires a verified backup and cannot overwrite later valid work during recovery', async () => {
  const { store, admin } = setup()
  const before = store.dump()
  const preview = await admin.previewProjectDeletion(['discard'])
  const failing = vi.spyOn(store, 'dump').mockImplementationOnce(() => { throw new StorageError('offline') })
  await expect(admin.deleteProjects(preview.id)).rejects.toMatchObject({ kind: 'offline' })
  failing.mockRestore()
  expect(store.dump()).toEqual(before)
  const fresh = await admin.previewProjectDeletion(['discard'])
  await admin.deleteProjects(fresh.id)
  await store.write('entries/bob/2026-03.json', () => [keep, { ...keep, id: 'later' }])
  expect(() => store.restoreProjectDeletionBackup()).toThrow(StorageError)
  expect((await admin.listAllEntries()).map(({ id }) => id)).toEqual(['keep', 'later'])
})

it('blocks workers and leaders, and allows only read-only previews for GitHub admins', async () => {
  const { worker, leader } = setup()
  for (const adapter of [worker, leader]) {
    await expect(adapter.previewProjectDeletion(['discard'])).rejects.toMatchObject({ kind: 'forbiddenRole' })
    await expect(adapter.deleteProjects('fake')).rejects.toMatchObject({ kind: 'forbiddenRole' })
  }
  const api = new FakeGitHub('synthetic', 'delete-preview')
  for (const [path, content] of Object.entries(fixture())) api.putRaw(path, JSON.stringify(content))
  api.users['fixture-admin'] = 'alice'
  api.admins.add('alice')
  const git = createGitHubAdapter({ owner: 'synthetic', repo: 'delete-preview', branch: 'main', token: 'fixture-admin', fetchFn: api.fetch })
  await git.init()
  const head = api.head
  const preview = await git.previewProjectDeletion(['discard'])
  expect(preview).toMatchObject({ entryCount: 2, isolated: false })
  await expect(git.deleteProjects(preview.id)).rejects.toMatchObject({ kind: 'forbidden' })
  expect(api.head).toBe(head)
  expect(api.log.every((request) => request.startsWith('GET '))).toBe(true)
  const blobs = api.count('GET /repos/synthetic/delete-preview/git/blobs/')
  await git.previewProjectDeletion(['discard'])
  expect(api.count('GET /repos/synthetic/delete-preview/git/blobs/')).toBe(blobs)
})

it('keeps archive references and timers intact, and restores availability with its old favorite', async () => {
  const { admin, store } = setup()
  await store.write('timers/alice.json', () => ({ ...retainedTimer, login: 'alice', projectId: 'discard' }))
  const favorites = await admin.getProjectFavorites()
  const history = await admin.listAllEntries()
  const running = await admin.getTimer()
  const archive = (archived: boolean) => admin.updateWorkspace((current) => ({ ...current, projects: current.projects.map((project) =>
    project.id === 'discard' ? { ...project, archived } : project) }), 'test archive')
  const archived = await archive(true)
  expect(availableProjects(archived, ['alice']).map(({ id }) => id)).toEqual(['other'])
  expect(await admin.getProjectFavorites()).toEqual(favorites)
  expect(await admin.getTimer()).toEqual(running)
  expect(await admin.listAllEntries()).toEqual(history)
  expect(availableProjects(await archive(false), ['alice']).map(({ id }) => id)).toEqual(['discard', 'other'])
  expect(await admin.getProjectFavorites()).toContain('discard')
})

it('retries the workspace SHA guard without overwriting an unrelated concurrent change or a changed preview', async () => {
  const api = new FakeGitHub('synthetic', 'delete-preview')
  for (const [path, content] of Object.entries(fixture())) api.putRaw(path, JSON.stringify(content))
  api.users['fixture-admin'] = 'alice'
  api.admins.add('alice')
  const adapter = createGitHubAdapter({ owner: 'synthetic', repo: 'delete-preview', branch: 'main', token: 'fixture-admin', fetchFn: api.fetch,
    treeTtlMs: 0, sleep: async () => {} })
  const operation = { type: 'archive' } as const
  const archive = async (beforePut: () => void) => {
    const preview = planProjectEdit(await adapter.getWorkspace(), ['discard'], operation)
    api.beforePut = () => { api.beforePut = null; beforePut() }
    return adapter.updateWorkspace((current) => {
      const currentPlan = planProjectEdit(current, ['discard'], operation)
      if (!currentPlan.valid || currentPlan.key !== preview.key) throw new StorageError('conflict')
      return currentPlan.workspace
    }, 'archive synthetic project', true)
  }
  const changes = () => api.json('workspace.json') as ReturnType<typeof fixture>['workspace.json']
  await expect(archive(() => {
    const current = changes()
    api.putRaw('workspace.json', JSON.stringify({ ...current, settingsExtra: { untouched: false },
      projects: current.projects.map((project) => project.id === 'other' ? { ...project, name: 'Concurrent unrelated name' } : project),
    }))
  })).resolves.toMatchObject({ projects: [{ id: 'discard', archived: true }, { name: 'Concurrent unrelated name' }] })
  expect(changes().settingsExtra.untouched).toBe(false)
  const current = changes()
  api.putRaw('workspace.json', JSON.stringify({ ...current, projects: current.projects.map((project) => ({ ...project, archived: false })) }))
  await expect(archive(() => {
    const snapshot = changes()
    api.putRaw('workspace.json', JSON.stringify({ ...snapshot, projects: snapshot.projects.map((project) => project.id === 'discard'
      ? { ...project, name: 'Concurrent selected name' } : project) }))
  })).rejects.toMatchObject({ kind: 'conflict' })
  expect(changes().projects[0]).toMatchObject({ name: 'Concurrent selected name', archived: false })
  expect(api.json('entries/bob/2026-03.json')).toEqual([removeMarch, keep])
})

it('does not silently replace invalid stored access data in a batch update', async () => {
  const { admin, store } = setup()
  await store.write('workspace.json', () => ({ ...fixture()['workspace.json'], study: { futureSchema: true } }))
  const before = store.dump()
  await expect(admin.updateWorkspace((workspace) => ({ ...workspace, study: { sharedProjectIds: [], groups: [], direct: [] } }),
    'bulk update', true)).rejects.toMatchObject({ kind: 'corruptData' })
  expect(store.dump()).toEqual(before)
})
