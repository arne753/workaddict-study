import { runAdapterContract } from '../contract'
import { isStorageError } from '../errors'
import type { BlobCache } from './blobCache'
import { GitHubClient } from './client'
import { FakeGitHub } from './fakeGitHub'
import { gitBlobSha } from './githubStore'
import { checkLogin, createGitHubAdapter, refreshRepositoryMeasurements } from './githubAdapter'

function memoryCache(): BlobCache {
  const m = new Map<string, string>()
  return {
    get: async (k) => m.get(k),
    set: async (k, v) => void m.set(k, v),
    clear: async () => m.clear(),
  }
}

function adapterFor(gh: FakeGitHub, token: string, opts?: { treeTtlMs?: number }) {
  return createGitHubAdapter({
    token,
    owner: gh.owner,
    repo: gh.repo,
    branch: 'main',
    fetchFn: gh.fetch,
    cache: memoryCache(),
    treeTtlMs: opts?.treeTtlMs ?? 0,
    sleep: async () => {},
  })
}

function fake() {
  const gh = new FakeGitHub()
  gh.users = { 'tok-a': 'alice', 'tok-b': 'bob' }
  gh.admins.add('alice')
  return gh
}

runAdapterContract('github (fake API)', async () => {
  const gh = fake()
  return {
    alice: adapterFor(gh, 'tok-a'),
    bob: adapterFor(gh, 'tok-b'),
    newerSchema: async () => {
      const other = fake()
      other.putRaw('tracker.json', JSON.stringify({ schemaVersion: 999, createdAt: '' }))
      return adapterFor(other, 'tok-a')
    },
  }
})

describe('GitHub adapter specifics', () => {
  it('shares in-flight entry blobs and the decoded history between range and full-history reads', async () => {
    const gh = fake()
    const viewer = adapterFor(gh, 'tok-b')
    await viewer.init()
    const start = '2026-09-10T00:00:00.000Z'
    const end = '2026-10-10T00:00:00.000Z'
    const path = 'entries/alice/2026-09.json'
    const entry = { id: 'entry', login: 'alice', start, end, description: 'Synthetic', projectId: null,
      tagIds: [], createdAt: start, updatedAt: end }
    gh.putRaw(path, JSON.stringify([entry]))
    const blob = `GET /repos/team/data/git/blobs/${gh.files.get(path)!.sha}`
    gh.blobDelayMs = 30
    gh.log = []
    const [range, all, simultaneous] = await Promise.all([
      viewer.listEntries({ from: new Date(start), to: new Date(end) }), viewer.listAllEntries(), viewer.listAllEntries(),
    ])
    expect(range).toEqual([entry])
    expect(all).toBe(simultaneous)
    expect(gh.count(blob)).toBe(1)
    expect(gh.count('GET /repos/team/data/git/trees/')).toBe(1)
    await adapterFor(gh, 'tok-a').startTimer({ description: 'Live', projectId: null, tagIds: [] })
    expect(await viewer.listAllEntries()).toBe(all)
    gh.putRaw(path, JSON.stringify([{ ...entry, description: 'Remote edit' }]))
    expect(await viewer.listAllEntries()).toEqual([{ ...entry, description: 'Remote edit' }])
  })

  it('uses the confirmed description in an atomic stop without allowing a cross-member edit', async () => {
    const gh = fake()
    const leader = adapterFor(gh, 'tok-a')
    const worker = adapterFor(gh, 'tok-b')
    await worker.init()
    const { timer } = await worker.startTimer({ description: 'Before', projectId: null, tagIds: [] })
    const target = { login: 'bob', timerId: timer.id }
    await expect(leader.stopTimer(new Date(), target, 'Not allowed')).rejects.toMatchObject({ kind: 'forbidden' })
    const commits = gh.commits
    const stopped = await worker.stopTimer(new Date(), target, 'Latest draft')
    expect(stopped).toMatchObject({ id: timer.id, description: 'Latest draft' })
    expect(gh.commits - commits).toBe(1)
    await expect(worker.stopTimer(new Date(), target, 'Do not overwrite')).resolves.toBeNull()
    expect(await worker.listAllEntries()).toEqual([stopped])
    expect(await worker.getTimer()).toBeNull()
  })

  it('lets a timer update overtake queued historical blobs within the same request cap', async () => {
    const gh = fake()
    const viewer = adapterFor(gh, 'tok-b')
    await viewer.init()
    const start = new Date(Date.now() - 3_600_000).toISOString()
    const timerPath = 'timers/bob.json'
    for (let month = 1; month <= 12; month++) {
      for (const login of ['alice', 'bob', 'charlie', 'dave']) {
        gh.putRaw(`entries/${login}/2025-${String(month).padStart(2, '0')}.json`, '[]')
      }
    }
    gh.blobDelayMs = 30
    gh.log = []
    const history = viewer.listAllEntries()
    await vi.waitFor(() => expect(gh.count('GET /repos/team/data/git/blobs/')).toBeGreaterThanOrEqual(8))
    gh.putRaw(timerPath, JSON.stringify({ id: 'timer', login: 'bob', description: 'Live', start, projectId: null, tagIds: [] }))
    await expect(viewer.listTimers()).resolves.toMatchObject([{ description: 'Live' }])
    await history
    const blobs = gh.log.filter((request) => request.startsWith('GET /repos/team/data/git/blobs/'))
    const liveIndex = blobs.indexOf(`GET /repos/team/data/git/blobs/${gh.files.get(timerPath)!.sha}`)
    expect(liveIndex).toBeGreaterThanOrEqual(0)
    expect(liveIndex).toBeLessThan(blobs.length - 1)
    expect(gh.peakBlobsInFlight).toBeLessThanOrEqual(8)
  })

  const favoriteWorkspace = {
    projects: [
      { id: 'physics', name: 'Physics', color: '#8080ff', archived: false },
      { id: 'math', name: 'Math', color: '#22aa99', archived: false },
      { id: 'archive', name: 'Old project', color: '#555555', archived: true },
    ],
    tags: [],
  }

  it('starts empty and synchronizes favorites across independent devices without changing other users or workspaces', async () => {
    const gh = fake()
    gh.putRaw('workspace.json', JSON.stringify(favoriteWorkspace))
    const worker = adapterFor(gh, 'tok-b')
    const otherDevice = adapterFor(gh, 'tok-b')
    const alice = adapterFor(gh, 'tok-a')
    await worker.init()
    await expect(worker.getProjectFavorites()).resolves.toEqual([])
    expect(gh.json('preferences/bob.json')).toBeUndefined()
    await Promise.all([worker.setProjectFavorite('physics', true), alice.setProjectFavorite('math', true)])
    expect(gh.json('preferences/bob.json')).toEqual({ favoriteProjectIds: ['physics'] })
    expect(gh.json('preferences/alice.json')).toEqual({ favoriteProjectIds: ['math'] })
    await expect(otherDevice.getProjectFavorites()).resolves.toEqual(['physics'])
    await otherDevice.setProjectFavorite('physics', false)
    await expect(worker.getProjectFavorites()).resolves.toEqual([])
    await expect(adapterFor(fake(), 'tok-a').getProjectFavorites()).resolves.toEqual([])
    expect(gh.json('workspace.json')).toEqual(favoriteWorkspace)
  })

  it('merges concurrent same-account changes and preserves unknown data in preferences', async () => {
    const gh = fake()
    gh.putRaw('workspace.json', JSON.stringify(favoriteWorkspace))
    gh.putRaw('preferences/bob.json', JSON.stringify({ favoriteProjectIds: [], unknownOption: { theme: 'dark' } }))
    await Promise.all([
      adapterFor(gh, 'tok-b').setProjectFavorite('physics', true),
      adapterFor(gh, 'tok-b').setProjectFavorite('math', true),
    ])
    expect(gh.json('preferences/bob.json')).toMatchObject({
      favoriteProjectIds: expect.arrayContaining(['physics', 'math']), unknownOption: { theme: 'dark' },
    })
  })

  it('does not overwrite corrupt preferences or save after an access change wins the race', async () => {
    const gh = fake()
    gh.putRaw('workspace.json', JSON.stringify(favoriteWorkspace))
    const worker = adapterFor(gh, 'tok-b')
    gh.beforeRefUpdate = () => {
      gh.beforeRefUpdate = null
      gh.putRaw('workspace.json', JSON.stringify({ ...favoriteWorkspace, study: {
        groups: [{ id: 'exclusive', name: 'Exclusive', members: ['alice'], projectIds: ['physics'] }],
        direct: [], sharedProjectIds: ['math', 'archive'],
      } }))
    }
    for (const id of ['physics', 'archive', 'missing']) {
      await expect(worker.setProjectFavorite(id, true)).rejects.toMatchObject({ kind: 'projectNotAssigned' })
    }
    expect(gh.json('preferences/bob.json')).toBeUndefined()
    gh.putRaw('preferences/bob.json', 'null')
    await expect(worker.getProjectFavorites()).rejects.toMatchObject({ kind: 'corruptData' })
    await expect(worker.setProjectFavorite('math', true)).rejects.toMatchObject({ kind: 'corruptData' })
    expect(gh.json('preferences/bob.json')).toBeNull()
  })

  it('refuses to open a public data repository before reading or writing its contents', async () => {
    const gh = fake()
    gh.privateRepo = false
    await expect(checkLogin({ token: 'tok-a', repo: `${gh.owner}/${gh.repo}` }, gh.fetch)).resolves.toMatchObject({ ok: false, error: 'publicRepo' })
    await expect(adapterFor(gh, 'tok-a').init()).rejects.toMatchObject({ kind: 'publicRepo' })
    expect(gh.count(`GET /repos/${gh.owner}/${gh.repo}/git/`)).toBe(0)
    expect(gh.commits).toBe(0)
  })

  it('polls timer metadata and changed blobs without fetching the historical tree', async () => {
    const gh = fake()
    const writer = adapterFor(gh, 'tok-a')
    const viewer = adapterFor(gh, 'tok-b')
    await writer.init()
    await viewer.init()
    await writer.startTimer({ description: 'First', projectId: null, tagIds: [] })
    expect(await viewer.listTimers()).toMatchObject([{ description: 'First' }])
    await writer.updateTimer({ description: 'Updated', projectId: 'physics' })
    gh.log.length = 0
    expect(await viewer.listTimers()).toMatchObject([{ description: 'Updated', projectId: 'physics' }])
    expect(gh.count(`GET /repos/${gh.owner}/${gh.repo}/git/trees/`)).toBe(0)
    expect(gh.count(`GET /repos/${gh.owner}/${gh.repo}/contents/timers`)).toBe(1)
    expect(gh.count(`GET /repos/${gh.owner}/${gh.repo}/git/blobs/`)).toBe(1)
    await writer.stopTimer()
    expect(await viewer.listTimers()).toEqual([])
    expect(await viewer.listAllEntries()).toMatchObject([{ description: 'Updated', projectId: 'physics' }])
  })

  it('can reconcile a timer stop against the observed revision instead of a still-cached archive tree', async () => {
    const gh = fake()
    const writer = adapterFor(gh, 'tok-a')
    await writer.init()
    await writer.startTimer({ description: 'Crossing session', projectId: null, tagIds: [] })
    const start = Date.now()
    let instant = start
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => instant)
    const fetch = gh.fetch
    gh.fetch = (input, init) => {
      if (String(input).includes('/git/trees/')) instant = Math.max(instant, start + 1000)
      return fetch(input, init)
    }
    try {
      const viewer = adapterFor(gh, 'tok-b', { treeTtlMs: 2000 })
      const initial = await viewer.listStudyHistory()
      expect(initial.entries).toEqual([])
      expect((await viewer.listStudyTimers()).timerRevision).toBe(initial.timerRevision)
      await writer.stopTimer()
      instant = start + 2100
      const live = await viewer.listStudyTimers()
      expect(live.timers).toEqual([])
      expect(live.timerRevision).not.toBe(initial.timerRevision)
      expect((await viewer.listStudyHistory()).timerRevision).toBe(initial.timerRevision)
      const refreshed = await viewer.listStudyHistory(true)
      expect(refreshed.timerRevision).toBe(live.timerRevision)
      expect(refreshed.entries).toMatchObject([{ description: 'Crossing session' }])
    } finally { clock.mockRestore() }
  })

  it('re-reads a concurrent description edit and saves it in the atomic stop', async () => {
    const gh = fake()
    const writer = adapterFor(gh, 'tok-a')
    await writer.init()
    const { timer } = await writer.startTimer({ description: 'Draft', projectId: null, tagIds: [] })
    gh.beforeRefUpdate = () => {
      gh.beforeRefUpdate = null
      gh.putRaw('timers/alice.json', JSON.stringify({ ...timer, description: 'Concurrent revision' }))
    }
    expect(await writer.stopTimer()).toMatchObject({ id: timer.id, description: 'Concurrent revision' })
    expect(await writer.listAllEntries()).toHaveLength(1)
    expect(await writer.getTimer()).toBeNull()
  })

  it('prepares a stop at the current head even when an older timer poll is in flight', async () => {
    const gh = fake()
    const starter = adapterFor(gh, 'tok-a')
    await starter.init()
    const fetch = gh.fetch
    let hold = false
    let captured!: () => void
    const capturedHead = new Promise<void>((resolve) => { captured = resolve })
    let release!: () => void
    const delayed = new Promise<void>((resolve) => { release = resolve })
    gh.fetch = async (input, init) => {
      const response = await fetch(input, init)
      if (hold && String(input).includes('/git/ref/heads/')) {
        hold = false
        captured()
        await delayed
      }
      return response
    }
    const stopper = adapterFor(gh, 'tok-a')
    await stopper.init()
    hold = true
    const poll = stopper.listTimers()
    await capturedHead
    try {
      const { timer } = await starter.startTimer({ description: 'Recent start', projectId: null, tagIds: [] })
      const stop = stopper.stopTimer(new Date(), { login: timer.login, timerId: timer.id })
      // If the stop joins the earlier poll, that poll will return the head before start.
      const result = await Promise.race([stop, new Promise<null>((resolve) => setTimeout(() => resolve(null), 1000))])
      expect(result).toMatchObject({ id: timer.id })
      expect(gh.json('timers/alice.json')).toBeNull()
    } finally {
      release()
      await poll
    }
    expect(await stopper.listAllEntries()).toEqual([expect.objectContaining({ id: expect.any(String), description: 'Recent start' })])
  })

  it('times out a lost GitHub ref response and confirms the same stored entry on retry', async () => {
    const gh = fake()
    const fetch = gh.fetch
    let committed!: () => void
    const reachedRefUpdate = new Promise<void>((resolve) => { committed = resolve })
    let loseResponse = true
    gh.fetch = async (input, init) => {
      const response = await fetch(input, init)
      if (loseResponse && init?.method === 'PATCH') {
        loseResponse = false
        committed()
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        })
      }
      return response
    }
    const writer = adapterFor(gh, 'tok-a')
    await writer.init()
    const fields = { description: 'Saved before the timeout', projectId: null, tagIds: [] }
    const { timer } = await writer.startTimer(fields, new Date(Date.now() - 3_600_000))
    const end = new Date()
    const args = [end, { login: timer.login, timerId: timer.id }, undefined, { originalStart: timer.start }] as const
    vi.useFakeTimers()
    try {
      const first = expect(writer.stopTimer(...args)).rejects.toMatchObject({ kind: 'timeout' })
      await reachedRefUpdate
      await vi.advanceTimersByTimeAsync(30_000)
      await first
      const head = gh.head
      expect(gh.json('timers/alice.json')).toBeNull()
      expect(await writer.stopTimer(...args)).toMatchObject({ id: timer.id, end: end.toISOString() })
      expect(gh.head).toBe(head)
      expect(await writer.listAllEntries()).toEqual([expect.objectContaining({ id: timer.id, end: end.toISOString() })])
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses to confirm a no-op from a branch head older than the timer already shown', async () => {
    const gh = fake()
    const starter = adapterFor(gh, 'tok-a')
    await starter.init()
    const older = gh.head
    const fetch = gh.fetch
    let lagging = false
    gh.fetch = (input, init) => lagging && String(input).includes('/git/ref/heads/')
      ? Promise.resolve(Response.json({ object: { sha: older } }))
      : fetch(input, init)
    const writer = adapterFor(gh, 'tok-a')
    await writer.init()
    const { timer } = await starter.startTimer(
      { description: 'Visible before reload', projectId: null, tagIds: [] }, new Date(Date.now() - 60_000),
    )
    expect(await writer.listTimers()).toMatchObject([{ id: timer.id }])
    const observedVersion = writer.getObservedTimerVersion({ login: timer.login, timerId: timer.id })
    expect(observedVersion).toBe(gh.head)
    lagging = true
    expect(await writer.listTimers()).toEqual([])
    expect(writer.getObservedTimerVersion({ login: timer.login, timerId: timer.id })).toBe(observedVersion)
    const end = new Date()
    const args = [end, { login: timer.login, timerId: timer.id }, undefined,
      { originalStart: timer.start, observedVersion }] as const
    await expect(writer.stopTimer(...args)).rejects.toMatchObject({ kind: 'conflict' })
    expect(gh.json('timers/alice.json')).toMatchObject({ id: timer.id })
    lagging = false
    await expect(writer.stopTimer(...args)).resolves.toMatchObject({ id: timer.id, end: end.toISOString() })
    expect(gh.json('timers/alice.json')).toBeNull()
  })

  it('pins a newly started timer to its Contents commit even if the cached parent changed', async () => {
    const gh = fake()
    const writer = adapterFor(gh, 'tok-a')
    await writer.init()
    const cachedHead = gh.head
    expect(await writer.listTimers()).toEqual([])
    gh.beforePut = () => {
      gh.beforePut = null
      gh.putRaw('unrelated.json', '{}')
    }
    const { timer } = await writer.startTimer({ description: 'Immediately stoppable', projectId: null, tagIds: [] })
    const target = { login: timer.login, timerId: timer.id }
    expect(gh.head).not.toBe(cachedHead)
    expect(writer.getObservedTimerVersion(target)).toBe(gh.head)
  })

  it('initializes an empty repository (409 on the head request)', async () => {
    const gh = fake()
    await adapterFor(gh, 'tok-a').init()
    expect(gh.json('tracker.json')).toMatchObject({ schemaVersion: 1 })
    expect(gh.json('workspace.json')).toEqual({ projects: [], tags: [] })
  })

  it('refreshing unchanged data costs one head request and no tree or blob requests', async () => {
    const gh = fake()
    const a = adapterFor(gh, 'tok-a')
    await a.init()
    await a.startTimer({ description: 'x', projectId: null, tagIds: [] })
    await a.stopTimer()
    const range = { from: new Date(0), to: new Date(Date.now() + 86_400_000) }
    await a.listEntries(range) // warm cache
    gh.log = []
    await a.listEntries(range)
    expect(gh.count('GET /repos/team/data/git/ref/heads/main')).toBe(1)
    expect(gh.count('GET /repos/team/data/git/trees')).toBe(0)
    expect(gh.count('GET /repos/team/data/git/blobs')).toBe(0)
  })

  it('reuses a confirmed file change even when the ref briefly reports its parent', async () => {
    const gh = fake()
    const a = adapterFor(gh, 'tok-a')
    await a.init()
    await a.getWorkspace()
    const lagging = gh.head
    await a.updateWorkspace(
      (ws) => ({ ...ws, tags: [{ id: 't', name: 'T', archived: false }] }),
      'add T',
    )
    gh.head = lagging // the ref briefly reports the commit before our write
    gh.log = []
    expect((await a.getWorkspace()).tags).toHaveLength(1)
    expect(gh.count('GET /repos/team/data/git/trees')).toBe(0)
  })

  it('refetches the tree after a write conflict', async () => {
    const gh = fake()
    const a = adapterFor(gh, 'tok-a')
    await a.init()
    let injected = false
    gh.beforePut = (path) => {
      if (!injected && path === 'workspace.json') {
        injected = true
        gh.putRaw(path, '{"projects":[],"tags":[{"id":"b","name":"B","archived":false}]}')
      }
    }
    gh.log = []
    await a.updateWorkspace(
      (ws) => ({ ...ws, tags: [...ws.tags, { id: 'a', name: 'A', archived: false }] }),
      'add A',
    )
    expect(gh.count('GET /repos/team/data/git/trees')).toBe(1)
    expect(gh.count('PUT /repos/team/data/contents/workspace.json')).toBe(2)
    expect((gh.json('workspace.json') as { tags: { id: string }[] }).tags.map((t) => t.id)).toEqual(
      ['b', 'a'],
    )
  })

  it('limits blob requests on a cold cache to 8 in flight, across concurrent reads', async () => {
    const gh = fake()
    const month = (i: number) => `2025-${String((i % 12) + 1).padStart(2, '0')}`
    for (let i = 0; i < 40; i++) {
      const login = `user${Math.floor(i / 12)}`
      gh.putRaw(
        `entries/${login}/${month(i)}.json`,
        JSON.stringify([
          {
            id: String(i),
            login,
            start: `${month(i)}-10T08:00:00.000Z`,
            end: `${month(i)}-10T09:00:00.000Z`,
            description: '',
            projectId: null,
            tagIds: [],
            createdAt: '',
            updatedAt: '',
          },
        ]),
      )
    }
    for (let i = 0; i < 4; i++) gh.putRaw(`timers/user${i}.json`, 'null')
    const a = adapterFor(gh, 'tok-a', { treeTtlMs: 2000 })
    gh.blobDelayMs = 5
    gh.log = []
    const [entries] = await Promise.all([a.listAllEntries(), a.listTimers()])
    expect(entries).toHaveLength(40)
    expect(gh.count('GET /repos/team/data/git/blobs')).toBe(44)
    expect(gh.peakBlobsInFlight).toBe(8)
  })

  it('fetches only the changed file after another member writes', async () => {
    const gh = fake()
    const a = adapterFor(gh, 'tok-a')
    const b = adapterFor(gh, 'tok-b')
    await a.init()
    const mk = (login: string, day: number) => ({
      id: crypto.randomUUID(),
      login,
      start: `2026-09-${day}T08:00:00Z`,
      end: `2026-09-${day}T09:00:00Z`,
      description: '',
      projectId: null,
      tagIds: [],
      createdAt: '',
      updatedAt: '',
    })
    await a.saveEntry(mk('alice', 10))
    await b.saveEntry(mk('bob', 11))
    const range = { from: new Date('2026-09-01'), to: new Date('2026-09-30') }
    expect(await a.listEntries(range)).toHaveLength(2)
    await b.saveEntry(mk('bob', 12))
    gh.log = []
    expect(await a.listEntries(range)).toHaveLength(3)
    expect(gh.count('GET /repos/team/data/git/ref/heads/main')).toBe(1)
    expect(gh.count('GET /repos/team/data/git/trees')).toBe(1)
    expect(gh.count('GET /repos/team/data/git/blobs')).toBe(1)
  })

  it('writes descriptive commit messages', async () => {
    const gh = fake()
    const messages: string[] = []
    const orig = gh.fetch
    gh.fetch = async (input, init) => {
      if (init?.method === 'PUT' || (init?.method === 'POST' && String(input).endsWith('/git/commits'))) {
        messages.push(JSON.parse(String(init.body)).message)
      }
      return orig(input, init)
    }
    const a = adapterFor(gh, 'tok-a')
    await a.init()
    await a.saveEntry({
      id: '1',
      login: 'alice',
      start: '2026-09-21T08:00:00Z',
      end: '2026-09-21T10:00:00Z',
      description: 'Fix login',
      projectId: null,
      tagIds: [],
      createdAt: '',
      updatedAt: '',
    })
    expect(messages.at(-1)).toBe('entry: add 2:00 "Fix login" (alice)')

    await a.setRole('bob', 'leader')
    expect(messages.at(-1)).toBe('role: set bob to leader (alice)')

    const b = adapterFor(gh, 'tok-b')
    const alices = (await b.listAllEntries())[0]!
    await b.deleteEntry(alices)
    expect(messages.at(-1)).toBe('entry: delete "Fix login" for alice (bob)')
    await b.saveEntry({ ...alices, id: '2', description: 'Missed call' })
    expect(messages.at(-1)).toBe('entry: add 2:00 "Missed call" for alice (bob)')
    expect(gh.json('roles.json')).toEqual({ roles: { bob: 'leader' } })

    const { timer } = await a.startTimer(
      { description: 'Support', projectId: null, tagIds: [] },
      new Date('2026-09-21T09:00:00Z'),
    )
    await b.stopTimer(new Date('2026-09-21T17:00:00Z'), { login: 'alice', timerId: timer.id })
    expect(messages.at(-1)).toBe('timer: stop (alice, by bob)')
    const next = await a.startTimer({ description: '', projectId: null, tagIds: [] })
    await b.discardTimer({ login: 'alice', timerId: next.timer.id })
    expect(messages.at(-1)).toBe('timer: discard (alice, by bob)')
  })

  it("treats a personal repository's owner as admin even without a permissions object", async () => {
    const gh = new FakeGitHub('carol', 'data')
    gh.users = { 'tok-c': 'carol', 'tok-b': 'bob' }
    gh.accounts.carol = 'User'
    const orig = gh.fetch
    gh.fetch = async (input, init) => {
      const res = await orig(input, init)
      if (new URL(String(input)).pathname !== '/repos/carol/data') return res
      const body = (await res.json()) as Record<string, unknown>
      delete body.permissions
      return new Response(JSON.stringify(body), { status: 200 })
    }
    expect(await adapterFor(gh, 'tok-c').getAccess()).toEqual({
      login: 'carol',
      role: 'leader',
      owner: true,
    })
    expect(await adapterFor(gh, 'tok-b').getAccess()).toMatchObject({
      role: 'worker',
      owner: false,
    })
  })

  it('does not use the personal owner name to override an explicit administrator denial', async () => {
    const gh = new FakeGitHub('carol', 'data')
    gh.users = { 'tok-c': 'carol' }
    gh.accounts.carol = 'User'
    expect(await adapterFor(gh, 'tok-c').getAccess()).toMatchObject({ login: 'carol', owner: false })
  })

  it('revokes cached diagnostics access when GitHub denies the metadata refresh', async () => {
    const gh = fake()
    let denied = false
    const fetch = gh.fetch
    gh.fetch = (input, init) => denied && new URL(String(input)).pathname === '/repos/team/data'
      ? Promise.resolve(new Response('{}', { status: 404 })) : fetch(input, init)
    const adapter = adapterFor(gh, 'tok-a')
    expect(await adapter.getAccess()).toMatchObject({ owner: true })
    denied = true
    await expect(refreshRepositoryMeasurements(adapter)).rejects.toMatchObject({ kind: 'notFound' })
    expect(await adapter.getAccess()).toMatchObject({ owner: false })
    expect(gh.log).not.toContain('GET /repos/arne753/workaddict-study')
  })

  it('marks collaborators with admin permission as owners', async () => {
    const gh = fake()
    const team = await adapterFor(gh, 'tok-b').listRoles()
    expect(team.members.map((m) => [m.login, m.role, m.owner])).toEqual([
      ['alice', 'leader', true],
      ['bob', 'worker', false],
    ])
  })

  it('reuses the admin permission instead of asking GitHub on every write', async () => {
    const gh = fake()
    const a = adapterFor(gh, 'tok-a')
    await a.init()
    for (const name of ['A', 'B', 'C']) {
      await a.updateWorkspace(
        (ws) => ({ ...ws, tags: [...ws.tags, { id: name, name, archived: false }] }),
        `add ${name}`,
      )
    }
    expect(gh.log.filter((l) => l === 'GET /repos/team/data')).toHaveLength(1)
  })

  it('re-applies changes after a concurrent write (conflict retry)', async () => {
    const gh = fake()
    const a = adapterFor(gh, 'tok-a')
    await a.init()
    let injected = false
    gh.beforePut = (path) => {
      if (path === 'workspace.json' && !injected) {
        injected = true
        gh.putRaw(
          'workspace.json',
          JSON.stringify({
            projects: [{ id: 'b', name: 'B', color: '#000', archived: false }],
            tags: [],
          }),
        )
      }
    }
    await a.updateWorkspace(
      (ws) => ({
        ...ws,
        projects: [...ws.projects, { id: 'a', name: 'A', color: '#000', archived: false }],
      }),
      'add A',
    )
    expect(
      (gh.json('workspace.json') as { projects: { name: string }[] }).projects.map((p) => p.name),
    ).toEqual(['B', 'A'])
  })

  it('gives up after repeated conflicts', async () => {
    const gh = fake()
    const a = adapterFor(gh, 'tok-a')
    await a.init()
    gh.beforePut = (path) => gh.putRaw(path, '{"projects":[],"tags":[]}\n')
    await expect(a.updateWorkspace((ws) => ws, 'noop')).resolves.toBeDefined() // unchanged → no write
    await expect(
      a.updateWorkspace(
        (ws) => ({ ...ws, tags: [{ id: 't', name: 'T', archived: false }] }),
        'add T',
      ),
    ).rejects.toSatisfy((e: unknown) => isStorageError(e, 'conflict'))
  })

  it('falls back to data logins when collaborators are forbidden', async () => {
    const gh = fake()
    gh.collaboratorsForbidden = true
    gh.putRaw('entries/carol/2026-09.json', '[]')
    const logins = (await adapterFor(gh, 'tok-a').listMembers()).map((m) => m.login)
    expect(logins).toEqual(['alice', 'carol'])
  })

  it('handles UTF-8 content (umlauts, emoji)', async () => {
    const gh = fake()
    const a = adapterFor(gh, 'tok-a')
    await a.init()
    await a.updateWorkspace(
      (ws) => ({ ...ws, tags: [{ id: 't', name: 'Überstunden 🚀', archived: false }] }),
      'add tag',
    )
    expect((await adapterFor(gh, 'tok-b').getWorkspace()).tags[0]?.name).toBe('Überstunden 🚀')
  })
})

describe('GitHub multi-file write (import)', () => {
  const mk = (login: string, month: string) => ({
    id: crypto.randomUUID(),
    login,
    start: `${month}-10T08:00:00.000Z`,
    end: `${month}-10T09:00:00.000Z`,
    description: '',
    projectId: null,
    tagIds: [],
    createdAt: '',
    updatedAt: '',
  })
  const data = () => ({
    workspace: { projects: [{ id: 'p', name: 'P', color: '#000', archived: false }], tags: [] },
    entries: ['alice', 'bob'].flatMap((l) => [mk(l, '2025-10'), mk(l, '2025-11')]),
  })

  async function setup(wrap?: (orig: typeof fetch) => typeof fetch) {
    const gh = fake()
    if (wrap) gh.fetch = wrap(gh.fetch)
    const a = adapterFor(gh, 'tok-a')
    await a.init()
    gh.log = []
    return { gh, a }
  }

  it('writes all files in exactly one commit with a constant number of requests', async () => {
    const { gh, a } = await setup()
    const before = gh.commits
    const entries = Array.from({ length: 100 }, (_, i) => mk(`user${i}`, '2025-10'))
    await a.importData({ workspace: data().workspace, entries }, 'Clockify workspace "Acme"')
    expect(gh.commits - before).toBe(1)
    expect(gh.count('PUT')).toBe(0)
    expect(gh.count('POST /repos/team/data/git/trees')).toBe(1)
    expect(gh.count('PATCH /repos/team/data/git/refs/heads/main')).toBe(1)
    expect(gh.messages.at(-1)).toBe('import: Clockify workspace "Acme" (alice)')
    expect([...gh.files.keys()].filter((p) => p.startsWith('entries/'))).toHaveLength(100)
  })

  it('stores entries by login and month, pretty-printed', async () => {
    const { gh, a } = await setup()
    await a.importData(data(), 'x')
    for (const p of [
      'entries/alice/2025-10.json',
      'entries/alice/2025-11.json',
      'entries/bob/2025-10.json',
      'entries/bob/2025-11.json',
    ]) {
      expect(gh.json(p)).toHaveLength(1)
    }
    expect(gh.files.get('workspace.json')!.text).toMatch(/^\{\n {2}"projects"/)
  })

  it('serves imported files from the cache afterwards', async () => {
    const { gh, a } = await setup()
    await a.importData(data(), 'x')
    gh.log = []
    // The fake uses synthetic blob SHAs, so only the tree is compared here.
    expect(await a.listAllEntries()).toHaveLength(4)
    expect(gh.count('GET /repos/team/data/git/trees')).toBe(1)
  })

  it('retries after a concurrent commit and re-validates', async () => {
    const { gh, a } = await setup()
    let injected = false
    gh.beforeRefUpdate = () => {
      if (!injected) {
        injected = true
        gh.putRaw('timers/bob.json', 'null')
      }
    }
    await a.importData(data(), 'x')
    expect(gh.count('PATCH')).toBe(2)
    expect(gh.json('timers/bob.json')).toBeNull()
    expect(gh.json('entries/bob/2025-10.json')).toHaveLength(1)
  })

  it('reassigns entries in one commit and removes emptied files', async () => {
    const { gh, a } = await setup()
    await a.importData(data(), 'x')
    const before = gh.commits
    expect(await a.reassignEntries('bob', 'carol', { before: new Date(2025, 10, 1) })).toBe(1)
    expect(gh.commits - before).toBe(1)
    expect(gh.messages.at(-1)).toBe('reassign: 1 entry from bob to carol before 2025-11-01 (alice)')
    expect(gh.files.has('entries/bob/2025-10.json')).toBe(false)
    expect(gh.json('entries/carol/2025-10.json')).toMatchObject([{ login: 'carol' }])
    expect(gh.json('entries/bob/2025-11.json')).toMatchObject([{ login: 'bob' }])
  })
  it('refuses a stale preview and an ID collision in a different member or month', async () => {
    const { gh, a } = await setup()
    await a.importData(data(), 'x')
    const before = gh.commits
    const entries = await a.listAllEntries()
    const source = entries.filter(({ login }) => login === 'bob')
    await expect(a.reassignEntries('bob', 'carol', {
      expected: { entries: source.slice(1), source: source.length, target: 0, total: entries.length },
    })).rejects.toMatchObject({ kind: 'reassignChanged' })
    expect(gh.commits).toBe(before)
    gh.putRaw('entries/carol/2025-12.json', JSON.stringify([{ ...mk('carol', '2025-12'), id: source[0]!.id }]))
    await expect(a.reassignEntries('bob', 'carol')).rejects.toMatchObject({ kind: 'reassignCollision' })
    expect(gh.files.has('entries/bob/2025-10.json')).toBe(true)
    expect(gh.json('entries/carol/2025-12.json')).toHaveLength(1)
  })
  it('rejects an unverified Clockify destination and does not duplicate entries on retry', async () => {
    const { gh, a } = await setup()
    gh.putRaw('entries/clockify.synthetic/2025-10.json', JSON.stringify([mk('clockify.synthetic', '2025-10')]))
    await expect(a.reassignEntries('clockify.synthetic', 'not-in-team')).rejects.toMatchObject({ kind: 'reassignTarget' })
    expect(await a.reassignEntries('clockify.synthetic', 'alice')).toBe(1)
    const after = gh.commits
    expect(await a.reassignEntries('clockify.synthetic', 'alice')).toBe(0)
    expect(gh.commits).toBe(after)
    expect(await a.listAllEntries()).toMatchObject([{ login: 'alice' }])
  })

  it('adds the same entry for several members in one commit', async () => {
    const { gh, a } = await setup()
    const before = gh.commits
    const saved = await a.saveEntries(
      ['alice', 'bob', 'carol'].map((l) => ({ ...mk(l, '2025-10'), description: 'Team meeting' })),
    )
    expect(gh.commits - before).toBe(1)
    expect(gh.messages.at(-1)).toBe('entry: add 1:00 "Team meeting" for 3 members (alice)')
    expect(gh.json('entries/carol/2025-10.json')).toEqual([saved[2]])
  })

  it('keeps an entry written concurrently while adding entries for several members', async () => {
    let concurrent: (() => void) | null = null
    const { gh, a } = await setup((orig) => async (input, init) => {
      if (concurrent && init?.method === 'POST' && String(input).endsWith('/git/trees')) {
        const write = concurrent
        concurrent = null
        write()
      }
      return orig(input, init)
    })
    const other = { ...mk('bob', '2025-10'), description: 'Stopped elsewhere' }
    concurrent = () => gh.putRaw('entries/bob/2025-10.json', JSON.stringify([other]))
    await a.saveEntries(['alice', 'bob'].map((l) => mk(l, '2025-10')))
    expect(gh.json('entries/bob/2025-10.json')).toHaveLength(2)
    expect(gh.json('entries/bob/2025-10.json')).toContainEqual(other)
  })

  it('shifts entries in one commit, moving them across months', async () => {
    const { gh, a } = await setup()
    await a.importData(data(), 'x')
    const before = gh.commits
    const range = { from: new Date('2025-10-01T00:00:00Z'), to: new Date('2025-10-31T23:59:59Z') }
    expect(await a.shiftEntries('bob', range, -2 * 3_600_000)).toBe(1)
    expect(gh.commits - before).toBe(1)
    expect(gh.messages.at(-1)).toBe(
      'shift: 1 entry of bob by -2:00 from 2025-10-01 to 2025-10-31 (alice)',
    )
    expect(gh.json('entries/bob/2025-10.json')).toMatchObject([
      { start: '2025-10-10T06:00:00.000Z', end: '2025-10-10T07:00:00.000Z' },
    ])
  })

  it('deletes a month file emptied by a shift', async () => {
    const { gh, a } = await setup()
    await a.importData(data(), 'x')
    await a.saveEntry({
      ...mk('alice', '2025-12'),
      start: '2025-12-01T00:30:00.000Z',
      end: '2025-12-01T01:30:00.000Z',
    })
    const range = { from: new Date('2025-12-01T00:00:00Z'), to: new Date('2025-12-01T23:59:59Z') }
    expect(await a.shiftEntries('alice', range, -3_600_000)).toBe(1)
    expect(gh.files.has('entries/alice/2025-12.json')).toBe(false)
    expect(gh.json('entries/alice/2025-11.json')).toHaveLength(2)
  })

  it('aborts a shift when the affected entries change meanwhile', async () => {
    const { gh, a } = await setup()
    await a.importData(data(), 'x')
    gh.beforeRefUpdate = () => {
      gh.beforeRefUpdate = null
      gh.putRaw('entries/bob/2025-10.json', JSON.stringify([mk('bob', '2025-10')]))
    }
    const range = { from: new Date('2025-10-01T00:00:00Z'), to: new Date('2025-10-31T23:59:59Z') }
    await expect(a.shiftEntries('bob', range, 3_600_000)).rejects.toSatisfy((e: unknown) =>
      isStorageError(e, 'conflict'),
    )
    expect(gh.json('entries/bob/2025-10.json')).toMatchObject([
      { start: '2025-10-10T08:00:00.000Z' },
    ])
  })

  it('writes the team time zone with a descriptive commit', async () => {
    const messages: string[] = []
    const { gh, a } = await setup((orig) => async (input, init) => {
      if (init?.method === 'PUT') messages.push(JSON.parse(String(init.body)).message)
      return orig(input, init)
    })
    await a.setTeamTimeZone('Europe/Vienna')
    expect(messages.at(-1)).toBe('settings: team time zone Europe/Vienna (alice)')
    expect(gh.json('workspace.json')).toMatchObject({ timeZone: 'Europe/Vienna' })
    await a.setTeamTimeZone(null)
    expect(messages.at(-1)).toBe('settings: team time zone cleared (alice)')
  })

  it('aborts a reassignment when the affected entries change meanwhile', async () => {
    const { gh, a } = await setup()
    await a.importData(data(), 'x')
    gh.beforeRefUpdate = () => {
      gh.beforeRefUpdate = null
      gh.putRaw('entries/carol/2025-10.json', JSON.stringify([mk('carol', '2025-10')]))
    }
    await expect(a.reassignEntries('bob', 'carol')).rejects.toSatisfy((e: unknown) =>
      isStorageError(e, 'conflict'),
    )
    expect(gh.json('entries/carol/2025-10.json')).toHaveLength(1)
    expect(gh.files.has('entries/bob/2025-10.json')).toBe(true)
  })

  it('writes nothing when data appears during the import', async () => {
    const { gh, a } = await setup()
    gh.beforeRefUpdate = () => {
      gh.beforeRefUpdate = null
      gh.putRaw('entries/carol/2026-09.json', JSON.stringify([mk('carol', '2026-09')]))
    }
    await expect(a.importData(data(), 'x')).rejects.toSatisfy((e: unknown) =>
      isStorageError(e, 'notEmpty'),
    )
    expect(gh.files.has('entries/alice/2025-10.json')).toBe(false)
  })

  it('reports a conflict after repeated concurrent commits, never forcing', async () => {
    const forced: unknown[] = []
    const { gh, a } = await setup((orig) => async (input, init) => {
      if (init?.method === 'PATCH') forced.push(JSON.parse(String(init.body)).force)
      return orig(input, init)
    })
    gh.beforeRefUpdate = () => gh.putRaw('timers/bob.json', 'null')
    await expect(a.importData(data(), 'x')).rejects.toSatisfy((e: unknown) =>
      isStorageError(e, 'conflict'),
    )
    expect(forced).toEqual([false, false, false, false])
    expect(gh.json('workspace.json')).toEqual({ projects: [], tags: [] })
  })

  it('writes nothing when a request fails', async () => {
    const { gh, a } = await setup((orig) => async (input, init) => {
      if (init?.method === 'POST' && String(input).endsWith('/git/commits')) {
        throw new TypeError('Failed to fetch')
      }
      return orig(input, init)
    })
    await expect(a.importData(data(), 'x')).rejects.toSatisfy(
      (e: unknown) => isStorageError(e, 'network') || isStorageError(e, 'offline'),
    )
    expect([...gh.files.keys()].some((p) => p.startsWith('entries/'))).toBe(false)
  })

  it('deletes old entry files in the same single commit when overwriting', async () => {
    const { gh, a } = await setup()
    gh.putRaw('entries/carol/2024-01.json', '[]')
    gh.putRaw('entries/alice/2025-10.json', '[]')
    const before = gh.commits
    await a.importData(data(), 'x', { overwrite: true })
    expect(gh.commits - before).toBe(1)
    expect(gh.files.has('entries/carol/2024-01.json')).toBe(false)
    expect(gh.json('entries/alice/2025-10.json')).toHaveLength(1)
    expect(gh.messages.at(-1)).toBe('import (replace existing data): x (alice)')
  })

  it('computes git blob SHAs like git hash-object', async () => {
    expect(await gitBlobSha('hello\n')).toBe('ce013625030ba8dba906f756967f9e9ca394464a')
  })
})

describe('GitHubClient error mapping', () => {
  const clientWith = (res: Response | Error) =>
    new GitHubClient({
      token: 't',
      fetchFn: async () => {
        if (res instanceof Error) throw res
        return res
      },
    })

  it('maps rate limits with reset time', async () => {
    const reset = Math.floor(Date.now() / 1000) + 600
    const err = await clientWith(
      new Response('{"message":"API rate limit exceeded"}', {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
      }),
    )
      .get('/x')
      .catch((e: unknown) => e)
    expect(isStorageError(err, 'rateLimit')).toBe(true)
    expect((err as { resetAt: Date }).resetAt.getTime()).toBe(reset * 1000)
  })

  it.each([
    [401, 'auth'],
    [403, 'forbidden'],
    [404, 'notFound'],
    [409, 'conflict'],
    [422, 'conflict'],
    [500, 'unknown'],
  ] as const)('maps %i to %s', async (status, kind) => {
    const err = await clientWith(new Response('{}', { status }))
      .get('/x')
      .catch((e: unknown) => e)
    expect(isStorageError(err, kind)).toBe(true)
  })

  it('maps network failures', async () => {
    const err = await clientWith(new TypeError('Failed to fetch'))
      .get('/x')
      .catch((e: unknown) => e)
    expect(isStorageError(err, 'network') || isStorageError(err, 'offline')).toBe(true)
  })
})

describe('checkLogin', () => {
  it('accepts a valid token with push access', async () => {
    const gh = fake()
    const r = await checkLogin({ token: 'tok-a', repo: 'team/data' }, gh.fetch)
    expect(r).toMatchObject({ ok: true, user: { login: 'alice' } })
  })

  it.each([
    [{ token: 'nope', repo: 'team/data' }, 'invalidToken'],
    [{ token: 'tok-a', repo: 'not a repo' }, 'badRepoFormat'],
  ])('rejects %o with %s', async (creds, error) => {
    expect(await checkLogin(creds, fake().fetch)).toMatchObject({ ok: false, error })
  })

  it('reports the OAuth scopes of classic tokens', async () => {
    const gh = fake()
    const withScopes: typeof fetch = async (input, init) => {
      const res = await gh.fetch(input, init)
      const headers = new Headers(res.headers)
      headers.set('X-OAuth-Scopes', 'repo, read:org')
      return new Response(res.body, { status: res.status, headers })
    }
    expect(await checkLogin({ token: 'tok-a', repo: 'team/data' }, withScopes)).toMatchObject({
      ok: true,
      scopes: ['repo', 'read:org'],
    })
    expect(await checkLogin({ token: 'tok-a', repo: 'team/data' }, fake().fetch)).toMatchObject({
      ok: true,
      scopes: null,
    })
  })

  it('rejects read-only access', async () => {
    const gh = fake()
    gh.push = false
    expect(await checkLogin({ token: 'tok-a', repo: 'team/data' }, gh.fetch)).toMatchObject({
      ok: false,
      error: 'noPushAccess',
      user: { login: 'alice' },
      ownerType: 'Organization',
    })
  })

  it('reports the owner type of the repository', async () => {
    expect(await checkLogin({ token: 'tok-a', repo: 'team/data' }, fake().fetch)).toMatchObject({
      ok: true,
      ownerType: 'Organization',
    })
  })

  describe('diagnoses a repository the token cannot reach', () => {
    it.each([
      ['team/other', 'orgRepoNotAccessible', 'Organization'],
      ['alice/data', 'ownRepoNotAccessible', 'User'],
      ['Alice/data', 'ownRepoNotAccessible', 'User'],
      ['bob/data', 'personalRepoNotAccessible', 'User'],
      ['tema/data', 'ownerNotFound', undefined],
    ])('%s → %s', async (repo, error, ownerType) => {
      const r = await checkLogin({ token: 'tok-a', repo }, fake().fetch)
      expect(r).toMatchObject({ ok: false, error, user: { login: 'alice' } })
      expect(r.ok === false && r.ownerType).toBe(ownerType ?? undefined)
    })

    it('treats a forbidden repository like a missing one', async () => {
      const gh = fake()
      const forbidden: typeof fetch = async (input, init) =>
        String(input).endsWith('/repos/team/secret')
          ? new Response(JSON.stringify({ message: 'Resource not accessible' }), { status: 403 })
          : gh.fetch(input, init)
      expect(await checkLogin({ token: 'tok-a', repo: 'team/secret' }, forbidden)).toMatchObject({
        ok: false,
        error: 'orgRepoNotAccessible',
      })
    })

    it('falls back to the general error when the owner lookup fails', async () => {
      const gh = fake()
      const failing: typeof fetch = async (input, init) =>
        String(input).includes('/users/')
          ? new Response(JSON.stringify({ message: 'Server error' }), { status: 500 })
          : gh.fetch(input, init)
      expect(await checkLogin({ token: 'tok-a', repo: 'team/other' }, failing)).toMatchObject({
        ok: false,
        error: 'repoNotFound',
      })
    })

    it.each([
      ['team/other', 'Organization'],
      ['alice/data', 'User'],
      ['bob/data', 'User'],
    ])('app token: %s → appNotInstalled', async (repo, ownerType) => {
      const gh = fake()
      gh.users['ghu_app'] = 'alice'
      const r = await checkLogin({ token: 'ghu_app', repo }, gh.fetch)
      expect(r).toMatchObject({ ok: false, error: 'appNotInstalled', ownerType })
    })

    it('app token: a missing owner stays ownerNotFound', async () => {
      const gh = fake()
      gh.users['ghu_app'] = 'alice'
      expect(await checkLogin({ token: 'ghu_app', repo: 'tema/data' }, gh.fetch)).toMatchObject({
        ok: false,
        error: 'ownerNotFound',
      })
    })

    it('asks for the owner only when the repository check fails', async () => {
      const gh = fake()
      await checkLogin({ token: 'tok-a', repo: 'team/data' }, gh.fetch)
      expect(gh.count('GET /users/')).toBe(0)
    })
  })
})

describe('untrusted repository data', () => {
  const ENTRIES = 'entries/bob/2026-09.json'
  const SEPT = { from: new Date('2026-09-01T00:00:00Z'), to: new Date('2026-09-30T23:59:59Z') }
  const mk = (id: string, login = 'bob') => ({
    id,
    login,
    start: '2026-09-10T08:00:00.000Z',
    end: '2026-09-10T09:00:00.000Z',
    description: id,
    projectId: null,
    tagIds: [],
    createdAt: '',
    updatedAt: '',
  })

  async function setup() {
    const gh = fake()
    const a = adapterFor(gh, 'tok-a')
    const b = adapterFor(gh, 'tok-b')
    await a.init()
    return { gh, a, b }
  }

  it('hides a malformed record, reports it, and keeps it on the next write', async () => {
    const { gh, b } = await setup()
    const broken = { id: 'x', login: 'bob' }
    gh.putRaw(ENTRIES, JSON.stringify([mk('e1'), broken]))
    expect((await b.listEntries(SEPT)).map((e) => e.id)).toEqual(['e1'])
    expect(b.dataProblems()).toEqual([
      { path: ENTRIES, version: gh.files.get(ENTRIES)!.sha, kind: 'records' },
    ])

    await b.saveEntry(mk('e2'))
    expect(gh.json(ENTRIES)).toEqual([mk('e1'), expect.objectContaining({ id: 'e2' }), broken])
  })

  it('does not count an entry that claims another member', async () => {
    const { gh, a } = await setup()
    gh.putRaw(ENTRIES, JSON.stringify([mk('e1'), mk('fake', 'alice')]))
    const all = await a.listAllEntries()
    expect(all.map((e) => `${e.login}:${e.id}`)).toEqual(['bob:e1'])
  })

  it('reads an unreadable file as empty and refuses to write it', async () => {
    const { gh, b } = await setup()
    gh.putRaw(ENTRIES, JSON.stringify({ entries: 42 }))
    expect(await b.listEntries(SEPT)).toEqual([])
    expect(b.dataProblems()).toMatchObject([{ path: ENTRIES, kind: 'unreadable' }])
    await expect(b.saveEntry(mk('e2'))).rejects.toSatisfy(
      (e: unknown) => isStorageError(e, 'corruptData') && e.path === ENTRIES,
    )
    expect(gh.json(ENTRIES)).toEqual({ entries: 42 })
  })

  it('reads invalid JSON as unreadable instead of failing the whole read', async () => {
    const { gh, b } = await setup()
    gh.putRaw(ENTRIES, '[{"id": ')
    gh.putRaw('entries/alice/2026-09.json', JSON.stringify([mk('a1', 'alice')]))
    expect((await b.listEntries(SEPT)).map((e) => e.id)).toEqual(['a1'])
    expect(b.dataProblems()).toMatchObject([{ path: ENTRIES, kind: 'unreadable' }])
  })

  it('never downloads a file above the size limit', async () => {
    const { gh, b } = await setup()
    gh.putRaw(ENTRIES, JSON.stringify([{ pad: 'x'.repeat(2 * 1024 * 1024) }]))
    const sha = gh.files.get(ENTRIES)!.sha
    gh.log = []
    expect(await b.listEntries(SEPT)).toEqual([])
    expect(gh.count(`GET /repos/team/data/git/blobs/${sha}`)).toBe(0)
    expect(b.dataProblems()).toMatchObject([{ path: ENTRIES, kind: 'unreadable' }])
  })

  it('clears the problem once the file is fixed', async () => {
    const { gh, b } = await setup()
    gh.putRaw(ENTRIES, JSON.stringify([mk('e1'), 'junk']))
    await b.listEntries(SEPT)
    expect(b.dataProblems()).toHaveLength(1)
    gh.putRaw(ENTRIES, JSON.stringify([mk('e1')]))
    await b.listEntries(SEPT)
    expect(b.dataProblems()).toEqual([])
  })

  it('ignores files whose path has an invalid login', async () => {
    const { gh, a } = await setup()
    gh.collaboratorsForbidden = true
    gh.putRaw('entries/a b/2026-09.json', JSON.stringify([mk('e1', 'a b')]))
    gh.putRaw('timers/-x.json', 'null')
    expect((await a.listMembers()).map((m) => m.login)).toEqual(['alice'])
    expect(await a.listAllEntries()).toEqual([])
  })

  it('keeps invalid records in place when reassigning entries', async () => {
    const { gh, a } = await setup()
    const broken = { id: 'x' }
    const jane = 'entries/clockify.jane/2026-09.json'
    gh.putRaw(jane, JSON.stringify([mk('j1', 'clockify.jane'), broken]))
    expect(await a.reassignEntries('clockify.jane', 'bob')).toBe(1)
    expect(gh.json(jane)).toEqual([broken])
    expect(gh.json(ENTRIES)).toEqual([expect.objectContaining({ id: 'j1', login: 'bob' })])
  })
})
