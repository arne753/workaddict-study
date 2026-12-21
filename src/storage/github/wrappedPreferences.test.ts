import { createBlobCache } from './blobCache'
import { FakeGitHub } from './fakeGitHub'
import { createGitHubAdapter } from './githubAdapter'
import { verifiedWeeklyWrappedAwards } from '../../domain/weeklyWrapped'
import { wrappedOpeningProof, wrappedWeekFromId } from '../../domain/wrappedWeek'

const opened = '2026-12-14T06:01:00.000Z'
const later = '2026-12-14T06:07:00.000Z'
const latest = '2026-W50'
const previous = '2026-W49'
const preference = 'preferences/bob.json'
const writeMessage = 'preferences: record Weekly Wrapped openings'

function fixture(repository = 'data') {
  const github = new FakeGitHub('team', repository)
  github.users = { 'owner-token': 'alice', 'worker-token': 'bob', 'leader-token': 'carol' }
  github.admins.add('alice')
  github.names.bob = 'Bob Example'
  github.putRaw('tracker.json', JSON.stringify({ schemaVersion: 1, createdAt: opened }))
  github.putRaw('workspace.json', JSON.stringify({ timeZone: 'Europe/Brussels', tags: [], projects: [
    { id: 'physics', name: 'Physics', color: '#8080ff', archived: false }, { id: 'math', name: 'Math', color: '#22aa99', archived: false },
  ] }))
  github.putRaw('roles.json', JSON.stringify({ roles: { carol: 'leader' } }))
  const adapter = (token = 'worker-token', treeTtlMs = 0, intercept?: (url: string) => Promise<void>) => createGitHubAdapter({
    token, owner: github.owner, repo: github.repo, branch: 'main', fetchFn: intercept ? async (url, init) => {
      await intercept(String(url))
      return github.fetch(url, init)
    } : github.fetch,
    cache: createBlobCache({ persist: false }), sleep: async () => {}, treeTtlMs,
  })
  return { github, adapter }
}

beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(Date.parse(later)) })
afterEach(() => vi.restoreAllMocks())

it('guards display names and preserves stable identities and concurrent preference edits', async () => {
  const { github, adapter } = fixture()
  const worker = adapter()
  const leader = adapter('leader-token')
  const owner = adapter('owner-token')
  const displayNames = 'preferences/workspace/display-names.json'
  const original = { favoriteProjectIds: ['physics'], wrappedViews: { [latest]: opened }, unknown: { keep: true } }
  github.putRaw(preference, JSON.stringify(original))
  github.putRaw(displayNames, JSON.stringify({ names: {}, unknown: { keep: true } }))
  const before = github.files.get('roles.json')?.sha
  await expect(worker.setDisplayName('Wrong target', 'alice')).rejects.toMatchObject({ kind: 'forbidden' })
  await expect(leader.setDisplayName('Wrong target', 'bob')).rejects.toMatchObject({ kind: 'forbidden' })
  await expect(owner.setDisplayName('Unknown target', 'not-a-member')).rejects.toMatchObject({ kind: 'forbidden' })
  await expect(worker.setDisplayName('Ａ‐ＬＩＣＥ')).rejects.toMatchObject({ kind: 'invalid' })
  await expect(worker.setDisplayName('B\u202eob')).rejects.toMatchObject({ kind: 'invalid' })
  github.beforeRefUpdate = () => {
    github.beforeRefUpdate = null
    github.putRaw(displayNames, JSON.stringify({ names: { carol: 'Carol Example' }, unknown: { keep: true }, fromOtherDevice: 1 }))
  }
  await expect(worker.setDisplayName('  Bob   Example  ')).resolves.toBe('Bob Example')
  expect(github.json(displayNames)).toEqual({ names: { carol: 'Carol Example', bob: 'Bob Example' }, unknown: { keep: true }, fromOtherDevice: 1 })
  expect((await owner.listMembers()).find(({ login }) => login === 'bob')).toMatchObject({ login: 'bob', displayName: 'Bob Example' })
  await expect(leader.setDisplayName('Bób Example')).rejects.toMatchObject({ kind: 'invalid' })
  await expect(owner.setDisplayName('My Name')).resolves.toBe('My Name')
  await expect(owner.setDisplayName('Robert', 'BOB')).resolves.toBe('Robert')
  await expect(owner.setDisplayName(null, 'bob')).resolves.toBeNull()
  expect(github.json(displayNames)).toMatchObject({ names: { carol: 'Carol Example', alice: 'My Name' }, fromOtherDevice: 1 })
  expect(github.json(displayNames)).not.toHaveProperty('names.bob')
  expect(github.json(preference)).toEqual(original)
  expect(github.files.get('roles.json')?.sha).toBe(before)
  expect((await fixture('other').adapter().listMembers()).find(({ login }) => login === 'bob')?.displayName).toBeUndefined()
})

it('keeps the first recorded timestamp and unknown historical times across devices and replays', async () => {
  const { github, adapter } = fixture()
  const worker = adapter()
  const otherDevice = adapter()
  github.putRaw(preference, JSON.stringify({ favoriteProjectIds: ['physics', 'physics'], extra: { choice: 'keep' } }))
  github.putRaw('preferences/alice.json', JSON.stringify({ favoriteProjectIds: ['math'] }))
  const count = github.commits
  await expect(worker.recordWrappedViews({ [latest]: opened, [previous]: null })).resolves.toEqual({ [latest]: opened, [previous]: null })
  await expect(otherDevice.getPersonalPreferences()).resolves.toEqual({ favoriteProjectIds: ['physics'], wrappedViews: { [latest]: opened, [previous]: null } })
  await expect(otherDevice.recordWrappedViews({ [latest]: later, [previous]: later })).resolves.toEqual({ [latest]: opened, [previous]: null })
  expect(github.commits - count).toBe(1)
  expect(github.json(preference)).toEqual({ favoriteProjectIds: ['physics', 'physics'], extra: { choice: 'keep' }, wrappedViews: { [latest]: opened, [previous]: null } })
  expect(github.json('preferences/alice.json')).toEqual({ favoriteProjectIds: ['math'] })
  await expect(adapter('owner-token').getPersonalPreferences()).resolves.toMatchObject({ wrappedViews: {} })
  await expect(fixture('other-data').adapter().getPersonalPreferences()).resolves.toMatchObject({ wrappedViews: {} })
})

it('resolves simultaneous openings to one commit and merges a concurrently written favorite', async () => {
  const { github, adapter } = fixture()
  const first = adapter()
  const second = adapter()
  github.putRaw(preference, JSON.stringify({ favoriteProjectIds: ['physics'], unknown: ['preserve'] }))
  const [desktop, phone] = await Promise.all([
    first.recordWrappedViews({ [latest]: opened }), second.recordWrappedViews({ [latest]: later }), adapter().setProjectFavorite('math', true),
  ])
  expect(desktop).toEqual(phone)
  expect([opened, later]).toContain(desktop[latest])
  expect(github.messages.filter((message) => message === writeMessage)).toHaveLength(1)
  expect(github.json(preference)).toEqual({ favoriteProjectIds: ['physics', 'math'], unknown: ['preserve'], wrappedViews: desktop })
})

it('writes no upcoming week before the Brussels Monday cutover and never writes an unreadable or public repository', async () => {
  const { github, adapter } = fixture()
  const worker = adapter()
  const commits = github.commits
  vi.mocked(Date.now).mockReturnValue(Date.parse('2026-12-14T05:59:59.999Z'))
  await expect(worker.recordWrappedViews({ [latest]: null })).rejects.toMatchObject({ kind: 'invalid' })
  expect(github.commits).toBe(commits)
  vi.mocked(Date.now).mockReturnValue(Date.parse('2026-12-14T06:00:00.000Z'))
  await expect(worker.recordWrappedViews({ [latest]: null })).resolves.toEqual({ [latest]: null })
  await expect(worker.recordWrappedViews({ '2026-W54': null })).rejects.toMatchObject({ kind: 'invalid' })
  github.putRaw(preference, JSON.stringify({ favoriteProjectIds: ['physics'], wrappedViews: 'unreadable' }))
  await expect(worker.recordWrappedViews({ [latest]: null })).rejects.toMatchObject({ kind: 'corruptData' })
  await expect(worker.getProjectFavorites()).resolves.toEqual(['physics'])
  expect(github.json(preference)).toEqual({ favoriteProjectIds: ['physics'], wrappedViews: 'unreadable' })
  github.privateRepo = false
  github.log = []
  await expect(worker.recordWrappedViews({ [latest]: null })).rejects.toMatchObject({ kind: 'publicRepo' })
  expect(github.log).toEqual(['GET /repos/team/data'])
})

it('checks current repository administration before every overview and limits reads to current eligible members', async () => {
  const { github, adapter } = fixture()
  github.putRaw(preference, JSON.stringify({ favoriteProjectIds: [], wrappedViews: { [latest]: opened, [previous]: null } }))
  github.putRaw('preferences/carol.json', JSON.stringify({ favoriteProjectIds: [], wrappedViews: 'unreadable' }))
  github.putRaw('preferences/former-member.json', JSON.stringify({ favoriteProjectIds: [], wrappedViews: { [latest]: opened } }))
  github.users['read-only-token'] = 'observer'
  github.readOnlyMembers.add('observer')
  github.putRaw('preferences/observer.json', JSON.stringify({ favoriteProjectIds: [], wrappedViews: { [latest]: opened } }))
  expect(await adapter('leader-token').getAccess()).toMatchObject({ owner: false, role: 'leader' })
  for (const token of ['worker-token', 'leader-token']) {
    github.log = []
    await expect(adapter(token).getWrappedAnalytics()).rejects.toMatchObject({ kind: 'forbidden' })
    expect(github.log.sort()).toEqual(['GET /repos/team/data', 'GET /user'])
  }
  const owner = adapter('owner-token')
  await expect(owner.getWrappedAnalytics()).resolves.toEqual({ zone: 'Europe/Brussels', members: [
    { member: { login: 'alice', avatarUrl: 'https://avatars/alice' }, views: {} },
    { member: { login: 'bob', name: 'Bob Example', avatarUrl: 'https://avatars/bob' }, views: { [latest]: opened, [previous]: null } },
    { member: { login: 'carol', avatarUrl: 'https://avatars/carol' }, views: null },
  ] })
  for (const login of ['former-member', 'observer']) {
    expect(github.count(`GET /repos/team/data/git/blobs/${github.files.get(`preferences/${login}.json`)!.sha}`)).toBe(0)
  }
  github.admins.delete('alice')
  github.log = []
  await expect(owner.getWrappedAnalytics()).rejects.toMatchObject({ kind: 'forbidden' })
  expect(github.log).toEqual(['GET /repos/team/data'])
})

it('includes every collaborator page but reads only preferences that exist', async () => {
  const { github, adapter } = fixture()
  for (let index = 1; index <= 100; index += 1) github.users[`synthetic-${index}`] = `student-${index}`
  const roster = await adapter('owner-token').getWrappedAnalytics()
  expect(roster.members).toHaveLength(103)
  expect(github.count('GET /repos/team/data/collaborators')).toBe(2)
  expect(github.count('GET /repos/team/data/git/blobs/')).toBe(1)
})

it('uses the entire verified Dashboard roster for Doorzetter', async () => {
  const { github, adapter } = fixture()
  for (let index = 1; index <= 100; index++) github.users[`synthetic-${index}`] = `student-${index}`
  const observer = adapter()
  await loadWrapped(observer)
  expect(observer.getWrappedTrophyMembers()?.size).toBe(103)
  expect(github.count('GET /repos/team/data/collaborators')).toBe(2)
})

it('adds one own preference blob read against a warm tree and one branch commit for a known opening', async () => {
  const { github, adapter } = fixture()
  const worker = adapter('worker-token', 30_000)
  github.putRaw(preference, JSON.stringify({ favoriteProjectIds: ['physics'] }))
  await worker.init()
  await worker.getCurrentUser()
  await worker.getWorkspace()
  github.log = []
  await worker.getPersonalPreferences()
  expect(github.log).toEqual([`GET /repos/team/data/git/blobs/${github.files.get(preference)!.sha}`])
  github.log = []
  await worker.recordWrappedViews({ [latest]: opened })
  expect(github.log.map((call) => call.replace(/\/git\/commits\/[^/]+$/, '/git/commits/:parent'))).toEqual([
    'GET /repos/team/data', 'GET /repos/team/data/git/ref/heads/main', 'GET /repos/team/data/git/commits/:parent',
    'POST /repos/team/data/git/trees', 'POST /repos/team/data/git/commits', 'PATCH /repos/team/data/git/refs/heads/main',
  ])
})

it('revalidates only the preference read against the current branch while the normal snapshot is still warm', async () => {
  const { github, adapter } = fixture()
  const viewer = adapter('worker-token', 2_000)
  await viewer.init()
  await expect(viewer.getPersonalPreferences()).resolves.toMatchObject({ wrappedViews: {} })
  await adapter().recordWrappedViews({ [latest]: opened })
  vi.mocked(Date.now).mockReturnValue(Date.parse(later) + 1_000)
  await expect(viewer.getPersonalPreferences()).resolves.toMatchObject({ wrappedViews: {} })
  await expect(viewer.getPersonalPreferences(true)).resolves.toMatchObject({ wrappedViews: { [latest]: opened } })
  await expect(viewer.getPersonalPreferences()).resolves.toMatchObject({ wrappedViews: {} })
  expect(github.messages.filter((message) => message === writeMessage)).toHaveLength(1)
})

it('projects only eligible Dashboard winners for the published week from shared snapshots without writes', async () => {
  const { github, adapter } = fixture()
  const worker = adapter()
  const carol = 'preferences/carol.json'
  const alice = 'preferences/alice.json'
  const record = (login: string, start: string, end: string) => ({
    id: `${login}-${start}`, login, projectId: 'physics', start, end, description: '', tagIds: [], createdAt: start, updatedAt: end,
  })
  github.putRaw('entries/alice/2026-11.json', JSON.stringify([record('alice', '2026-11-16T08:00:00Z', '2026-11-16T09:00:00Z')]))
  github.putRaw('entries/carol/2026-12.json', JSON.stringify([
    record('carol', '2026-12-03T05:00:00Z', '2026-12-03T07:00:00Z'), record('carol', '2026-12-10T05:00:00Z', '2026-12-10T09:00:00Z'),
  ]))
  github.putRaw('entries/former/2026-12.json', JSON.stringify([record('former', '2026-12-12T10:00:00Z', '2026-12-12T20:00:00Z')]))
  github.putRaw(carol, JSON.stringify({ favoriteProjectIds: ['physics'], wrappedViews: { [previous]: null } }))
  github.putRaw(alice, JSON.stringify({ wrappedViews: { [latest]: opened } }))
  github.putRaw('preferences/former.json', JSON.stringify({ wrappedViews: { [latest]: later } }))
  await worker.init()
  await worker.getWorkspace()
  await expect(worker.getWrappedTrophies()).resolves.toBeNull()
  await worker.listMembers()
  await worker.listStudyTimers()
  await worker.listStudyHistory()
  github.log = []
  await expect(worker.getWrappedTrophies()).resolves.toMatchObject({ weekId: latest, awards: [], viewed: [] })
  expect(github.log).toEqual([`GET /repos/team/data/git/blobs/${github.files.get(carol)!.sha}`])
  github.log = []
  vi.mocked(Date.now).mockReturnValue(Date.parse('2026-12-14T05:59:59Z'))
  await expect(worker.getWrappedTrophies()).resolves.toMatchObject({ weekId: previous, viewed: ['carol'] })
  expect(github.log).toEqual([])

  vi.mocked(Date.now).mockReturnValue(Date.parse(later) + 1)
  github.putRaw(carol, JSON.stringify({ wrappedViews: { [latest]: null, [previous]: 'malformed historical marker' } }))
  await expect(worker.getWrappedTrophies()).resolves.toMatchObject({ weekId: latest, viewed: [] })
  await worker.listStudyHistory(true)
  github.log = []
  const trophies = await worker.getWrappedTrophies()
  expect(trophies).toMatchObject({ weekId: latest, viewed: ['carol'] })
  expect(trophies?.awards.map(({ winner }) => winner.login)).toEqual(expect.arrayContaining(['carol']))
  expect(trophies?.awards.every(({ winner }) => winner.login === 'carol')).toBe(true)
  expect(github.log).toEqual([`GET /repos/team/data/git/blobs/${github.files.get(carol)!.sha}`])
  await expect(worker.getWrappedAnalytics()).rejects.toMatchObject({ kind: 'forbidden' })
  expect(github.messages).toEqual([])
  github.collaboratorsForbidden = true
  expect((await worker.listMembers()).map(({ login }) => login)).toContain('former')
  github.log = []
  const fallback = await worker.getWrappedTrophies()
  expect(fallback).toMatchObject({ weekId: latest, awards: [], viewed: [] })
  expect(fallback?.rosterRevision).toBe(worker.getWrappedTrophyRosterRevision())
  expect(fallback?.rosterRevision).not.toBe(trophies?.rosterRevision)
  expect(github.log).toEqual([])
  github.collaboratorsForbidden = false
  await worker.listMembers()
  github.putRaw('entries/carol/2026-12.json', '[]')
  const corrected = await worker.listStudyHistory(true)
  expect(corrected.historyRevision).not.toBe(trophies?.historyRevision)
  await expect(worker.getWrappedTrophies()).resolves.toMatchObject({ historyRevision: corrected.historyRevision, awards: [], viewed: [] })
})

const ledgerPath = 'wrapped/awards.json'
const weekWithBabbelaar = '2026-W51'
const reopenedAt = '2026-12-21T06:00:00.000Z'
const week51Window = { start: '2026-12-13T23:00:00.000Z', end: '2026-12-20T23:00:00.000Z' }
const admission = (joinedAt: string) => [{ joinedAt }]

function awardEntry(login: string, day: number, description = '') {
  const start = `2026-12-${String(day).padStart(2, '0')}T08:00:00Z`
  const end = start.replace('08:', '12:')
  return { id: `${login}-${day}`, login, projectId: 'physics', start, end, description, tagIds: [], createdAt: start, updatedAt: end }
}

async function loadWrapped(client: ReturnType<ReturnType<typeof fixture>['adapter']>) {
  await client.init()
  await client.getWorkspace()
  await client.listMembers()
  await client.listStudyTimers()
  await client.listStudyHistory(true)
}

async function openingProof(client: ReturnType<ReturnType<typeof fixture>['adapter']>, zone = 'Europe/Brussels', weekId = weekWithBabbelaar) {
  const login = (await client.getCurrentUser()).login
  await client.listMembers()
  const history = await client.listStudyHistory(true)
  const { timers } = await client.listStudyTimers()
  const { memberships } = await client.getWrappedAwardHistory()
  const week = wrappedWeekFromId(weekId, zone)!
  const awards = verifiedWeeklyWrappedAwards({ week, zone, now: Date.now(), verified: true,
    entries: history.entries, timers, eligibleMembers: client.getWrappedTrophyMembers(), memberships })!
  return wrappedOpeningProof(week, awards.filter(({ winner }) => winner.login === login).map(({ id }) => id))
}

it('verifies a completed week across new-week timer changes and rejects a crossing timer', async () => {
  vi.mocked(Date.now).mockReturnValue(Date.parse(reopenedAt))
  const { github, adapter } = fixture()
  github.putRaw('entries/bob/2026-12.json', JSON.stringify([awardEntry('bob', 18, 'verified notes')]))
  const winner = adapter()
  const proof = await openingProof(winner)
  const path = 'timers/carol.json'
  const timer = { id: 'ongoing', login: 'carol', projectId: 'physics', description: '', tagIds: [] }
  github.putRaw(path, JSON.stringify({ ...timer, start: '2026-12-20T23:00:00Z' }))
  await winner.listStudyTimers()
  await expect(winner.getWrappedTrophies()).resolves.toMatchObject({ weekId: weekWithBabbelaar })
  github.putRaw(path, JSON.stringify({ ...timer, start: '2026-12-20T22:59:59Z' }))
  await winner.listStudyTimers()
  await expect(winner.getWrappedTrophies()).resolves.toBeNull()
  await expect(winner.recordWrappedViews({ [weekWithBabbelaar]: reopenedAt }, proof)).rejects.toMatchObject({ kind: 'conflict' })
  expect(github.messages).toEqual([])
})

it('continues to require per-category grants after the W51 release', async () => {
  const next = '2026-W52'
  const now = '2026-12-28T07:00:00.000Z'
  vi.mocked(Date.now).mockReturnValue(Date.parse(now))
  const { github, adapter } = fixture()
  github.putRaw('entries/bob/2026-12.json', JSON.stringify([awardEntry('bob', 16), awardEntry('bob', 23)]))
  github.putRaw(preference, JSON.stringify({ favoriteProjectIds: [], wrappedViews: { [next]: null } }))
  github.putRaw(ledgerPath, JSON.stringify({ weeks: { [next]: { bob: ['nightOwl'] } } }))
  const observer = adapter('owner-token')
  await loadWrapped(observer)
  await expect(observer.getWrappedTrophies(true)).resolves.toMatchObject({ weekId: next, awards: [] })
  expect((await observer.getLifetimeWrappedAwards())[next]).toBeUndefined()
  const bob = adapter()
  await bob.recordWrappedViews({ [next]: now }, await openingProof(bob, 'Europe/Brussels', next))
  await observer.listStudyHistory(true)
  expect((await observer.getLifetimeWrappedAwards())[next]?.bob).toContain('grinder')
  expect((await observer.getLifetimeWrappedAwards())[next]?.bob).not.toContain('nightOwl')
})

it('confirms published awards atomically with the winner opening the current recap, not an archived recap', async () => {
  const { github, adapter } = fixture()
  const winner = adapter()
  github.putRaw('entries/bob/2026-12.json', JSON.stringify([awardEntry('bob', 3), awardEntry('bob', 10)]))
  github.putRaw(preference, JSON.stringify({ favoriteProjectIds: ['physics'], unknown: { keep: true } }))
  await loadWrapped(winner)
  const awardIds = (await winner.getWrappedTrophies())!.awards.map(({ id }) => id)
  expect(awardIds.length).toBeGreaterThan(1)
  await winner.recordWrappedViews({ [previous]: opened })
  expect(github.files.has(ledgerPath)).toBe(false)
  github.beforeRefUpdate = () => {
    github.beforeRefUpdate = null
    github.putRaw('workspace.json', JSON.stringify({ ...github.json('workspace.json') as Record<string, unknown>, unrelated: true }))
  }
  await winner.recordWrappedViews({ [latest]: opened })
  expect(github.json(ledgerPath)).toEqual({ weeks: { [latest]: { bob: awardIds } } })
  expect(github.messages).toEqual([writeMessage, writeMessage])
  expect(github.json(preference)).toEqual({ favoriteProjectIds: ['physics'], unknown: { keep: true },
    wrappedViews: { [previous]: opened, [latest]: opened } })
  await winner.recordWrappedViews({ [latest]: later })
  expect(github.messages).toHaveLength(2)
})

it('reissues W51 for a legacy viewer and an unopened winner, preserving both awards and preferences across conflicts', async () => {
  vi.mocked(Date.now).mockReturnValue(Date.parse('2026-12-21T06:05:00Z'))
  const { github, adapter } = fixture()
  const carol = adapter('leader-token')
  const bob = adapter()
  github.putRaw('entries/carol/2026-12.json', JSON.stringify([awardEntry('carol', 10, 'older notes'), awardEntry('carol', 17, 'verified notes win by words')]))
  github.putRaw('entries/bob/2026-12.json', JSON.stringify([awardEntry('bob', 16), awardEntry('bob', 18)]))
  const oldViews = { [latest]: opened, [weekWithBabbelaar]: null }
  github.putRaw('preferences/carol.json', JSON.stringify({ favoriteProjectIds: [], wrappedViews: oldViews }))
  const observer = adapter('owner-token')
  await loadWrapped(observer)
  await expect(observer.getWrappedTrophies(true)).resolves.toMatchObject({ weekId: weekWithBabbelaar, awards: [] })
  expect(github.files.has(ledgerPath)).toBe(false)
  const concurrent = { weeks: { [previous]: { alice: ['specialist', 'futureCategory'] } }, extra: { preserve: true } }
  const proof = await openingProof(carol)
  github.beforeRefUpdate = () => {
    github.beforeRefUpdate = null
    github.putRaw(ledgerPath, JSON.stringify(concurrent))
  }
  await carol.recordWrappedViews({ [weekWithBabbelaar]: reopenedAt }, proof)
  await observer.listStudyHistory(true)
  const result = await observer.getWrappedTrophies(true)
  const categories = result!.awards.map(({ id }) => id)
  expect(result?.awards.every(({ winner }) => winner.login === 'carol')).toBe(true)
  expect(categories).toContain('babbelaar')
  expect(github.json(ledgerPath)).toMatchObject({ ...concurrent, verifiedWeeksV2: { [weekWithBabbelaar]: { carol: categories } } })
  expect(github.json('preferences/carol.json')).toEqual({ favoriteProjectIds: [], wrappedViews: oldViews,
    wrappedVerifiedViewsV2: { [weekWithBabbelaar]: reopenedAt } })
  const version = github.files.get(ledgerPath)?.sha
  await Promise.all([carol, adapter('leader-token')].map((client) => client.recordWrappedViews({ [weekWithBabbelaar]: reopenedAt }, proof)))
  expect(github.files.get(ledgerPath)?.sha).toBe(version)
  vi.mocked(Date.now).mockReturnValue(Date.parse('2026-12-28T06:05:00Z'))
  await bob.recordWrappedViews({ [weekWithBabbelaar]: new Date(Date.now()).toISOString() }, await openingProof(bob))
  const reloaded = adapter('owner-token')
  await loadWrapped(reloaded)
  await expect(reloaded.getWrappedTrophies(true)).resolves.toMatchObject({ weekId: '2026-W52', awards: [] })
  const lifetime = await reloaded.getLifetimeWrappedAwards()
  expect(lifetime[previous]).toEqual(concurrent.weeks[previous])
  expect(lifetime[weekWithBabbelaar]?.carol).toEqual(expect.arrayContaining(categories))
  expect(lifetime[weekWithBabbelaar]?.bob).toContain('grinder')
  expect(github.messages.filter((message) => message === 'wrapped: confirm published weekly trophies')).toHaveLength(0)
  const otherWorkspace = fixture('different-workspace').adapter()
  await loadWrapped(otherWorkspace)
  await expect(otherWorkspace.getLifetimeWrappedAwards()).resolves.toEqual({})
})

it('ignores legacy W51 openings and serves verified awards without rereading the winner’s preferences', async () => {
  const release = Date.parse('2026-12-21T06:00:00Z')
  const { github, adapter } = fixture()
  const requests: string[] = []
  const observer = adapter('owner-token', 0, async (url) => { requests.push(url) })
  const winner = adapter()
  const short = { ...awardEntry('bob', 15, 'Één\t woord 🎉'), start: '2026-12-15T14:00:00Z', end: '2026-12-15T17:00:00Z' }
  for (const login of ['alice', 'carol']) {
    const shared = { ...awardEntry(login, 15, 'supercalifragilisticexpialidocious'),
      start: '2026-12-15T09:00:00Z', end: '2026-12-15T15:00:00Z' }
    github.putRaw(`entries/${login}/2026-12.json`, JSON.stringify([shared]))
  }
  github.putRaw('entries/bob/2026-12.json', JSON.stringify([awardEntry('bob', 10), short]))
  github.putRaw(preference, JSON.stringify({ favoriteProjectIds: ['physics'] }))
  const earlier = { [latest]: { alice: ['grinder', 'unknown-category'] } }
  const stale = { carol: ['babbelaar'] }
  github.putRaw(ledgerPath, JSON.stringify({ weeks: { ...earlier, [weekWithBabbelaar]: stale }, extra: { preserve: true } }))
  vi.mocked(Date.now).mockReturnValue(release - 1)
  await loadWrapped(observer)
  await expect(observer.getWrappedTrophies(true)).resolves.toMatchObject({ weekId: latest, awards: [] })
  await expect(winner.recordWrappedViews({ [weekWithBabbelaar]: null })).rejects.toMatchObject({ kind: 'invalid' })
  vi.mocked(Date.now).mockReturnValue(release)
  requests.length = 0
  const unopened = await observer.getWrappedTrophies(true)
  expect(unopened?.weekId).toBe(weekWithBabbelaar)
  expect(unopened?.awards.some(({ id }) => id === 'babbelaar' || id === 'doorzetter')).toBe(false)
  expect(unopened?.viewed).toEqual([])

  // An older client can still write an opening and an award under the former rules.
  github.putRaw(preference, JSON.stringify({ favoriteProjectIds: ['physics'], wrappedViews: { [weekWithBabbelaar]: null } }))
  await observer.listStudyHistory(true)
  expect((await observer.getWrappedTrophies(true))?.awards.some(({ winner }) => winner.login === 'bob')).toBe(false)
  expect((await observer.getLifetimeWrappedAwards())[weekWithBabbelaar]).toBeUndefined()
  await winner.recordWrappedViews({ [weekWithBabbelaar]: reopenedAt }, await openingProof(winner))
  await observer.listStudyHistory(true)
  const recovered = await observer.getWrappedTrophies(true)
  expect(recovered?.awards.filter(({ winner }) => winner.login === 'bob').map(({ id }) => id)).toEqual(['babbelaar', 'doorzetter'])
  const published = { ...stale, bob: ['doorzetter'] }
  expect(github.json(ledgerPath)).toEqual({
    weeks: { ...earlier, [weekWithBabbelaar]: published }, extra: { preserve: true }, babbelaarWords: { [weekWithBabbelaar]: ['bob'] },
    verifiedWeeksV2: { [weekWithBabbelaar]: { bob: ['babbelaar', 'doorzetter'] } },
  })
  const after = github.files.get(preference)!.sha
  const freshObserver = adapter('owner-token', 0, async (url) => { requests.push(url) })
  await loadWrapped(freshObserver)
  requests.length = 0
  const ledger = await freshObserver.getLifetimeWrappedAwards()
  expect(ledger[weekWithBabbelaar]).toEqual({ bob: ['doorzetter', 'babbelaar'] })
  const snapshot = await freshObserver.getWrappedTrophies(true)
  expect(snapshot?.awards.filter(({ winner }) => winner.login === 'bob')).toEqual([
    { id: 'babbelaar', winner: { login: 'bob', score: 2 } },
    { id: 'doorzetter', winner: { login: 'bob', score: 120 } },
  ])
  expect(requests.map((url) => url.split('/').at(-1))).toEqual([github.files.get(ledgerPath)!.sha])
  expect(requests.some((url) => url.endsWith(after))).toBe(false)
})

it('confirms the eligible W51 Comeback after opening and preserves historical and legacy ledger entries', async () => {
  const release = Date.parse('2026-12-21T06:00:00Z')
  const { github, adapter } = fixture()
  github.putRaw('entries/bob/2026-12.json', JSON.stringify([awardEntry('bob', 4), awardEntry('bob', 18)]))
  github.putRaw('entries/carol/2026-12.json', JSON.stringify([awardEntry('carol', 4), awardEntry('carol', 15), awardEntry('carol', 16)]))
  const weeks = { [latest]: { carol: ['comeback'] }, [weekWithBabbelaar]: { carol: ['comeback', 'nightOwl'] } }
  const memberships = { bob: admission('2026-11-16T00:00:00.000Z'), carol: admission('2026-12-14T06:00:00.000Z'), invalid: 'not evidence' }
  github.putRaw(ledgerPath, JSON.stringify({ weeks, memberships, extra: true }))
  const observer = adapter('owner-token')
  const member = adapter()
  vi.mocked(Date.now).mockReturnValue(release)
  await loadWrapped(observer)
  await loadWrapped(member)
  const initialMemberships = (await observer.getWrappedAwardHistory()).memberships
  const proof = await openingProof(member)
  expect(initialMemberships?.has('invalid')).toBe(false)
  expect((await observer.getWrappedTrophies(true))?.awards.some(({ id }) => id === 'comeback')).toBe(false)
  github.collaboratorsForbidden = true
  await member.listMembers()
  await expect(member.getWrappedTrophies()).resolves.toBeNull()
  await expect(member.recordWrappedViews({ [weekWithBabbelaar]: reopenedAt }, proof)).rejects.toMatchObject({ kind: 'conflict' })
  github.collaboratorsForbidden = false
  await member.listMembers()
  expect((await member.getWrappedTrophies())?.awards.find(({ id }) => id === 'comeback'))
    .toMatchObject({ winner: { login: 'bob', score: 4 * 3_600_000, previous: 0 } })
  await member.recordWrappedViews({ [weekWithBabbelaar]: reopenedAt }, proof)
  expect(github.json(ledgerPath)).toMatchObject({
    weeks, memberships, extra: true, comebackWinners: { [weekWithBabbelaar]: { bob: week51Window } },
  })
  await observer.listStudyHistory(true)
  expect((await observer.getWrappedAwardHistory()).memberships).toBe(initialMemberships)
  expect((await observer.getWrappedTrophies(true))?.awards.find(({ id }) => id === 'comeback')?.winner.login).toBe('bob')
  const confirmed = await observer.getLifetimeWrappedAwards()
  expect(confirmed[latest]?.carol).toEqual(['comeback'])
  expect(confirmed[weekWithBabbelaar]?.carol).toBeUndefined()
  expect(confirmed[weekWithBabbelaar]?.bob).toContain('comeback')

  const saved = github.json(ledgerPath) as Record<string, unknown>
  github.putRaw(ledgerPath, JSON.stringify({ ...saved, memberships: { ...memberships, bob: admission('2026-12-15T00:00:00.000Z') } }))
  await observer.listStudyHistory(true)
  expect((await observer.getWrappedAwardHistory()).memberships).not.toBe(initialMemberships)
  expect((await observer.getLifetimeWrappedAwards())[weekWithBabbelaar]?.bob).not.toContain('comeback')

  const laterMemberships = { ...memberships, bob: [
    { joinedAt: '2026-11-16T00:00:00.000Z', leftAt: '2026-12-29T00:00:00.000Z' },
    { joinedAt: '2027-01-03T00:00:00.000Z' },
  ] }
  github.putRaw(ledgerPath, JSON.stringify({ ...saved, memberships: laterMemberships }))
  await observer.listStudyHistory(true)
  expect((await observer.getLifetimeWrappedAwards())[weekWithBabbelaar]?.bob).toContain('comeback')
})

it('verifies a fresh collaborator roster for the opener even with an older roster request in flight', async () => {
  vi.mocked(Date.now).mockReturnValue(Date.parse('2026-12-21T06:00:00Z'))
  const { github, adapter } = fixture()
  github.putRaw('entries/bob/2026-12.json', JSON.stringify([awardEntry('bob', 4), awardEntry('bob', 18)]))
  github.putRaw('entries/carol/2026-12.json', JSON.stringify([awardEntry('carol', 15), awardEntry('carol', 17)]))
  github.putRaw(ledgerPath, JSON.stringify({ weeks: {},
    memberships: { bob: admission('2026-11-16T00:00:00.000Z'), carol: admission('2026-11-12T00:00:00.000Z') } }))
  for (const login of ['bob', 'carol']) {
    github.putRaw(`preferences/${login}.json`, JSON.stringify({ favoriteProjectIds: [], wrappedViews: { [weekWithBabbelaar]: null } }))
  }
  let holdNextRoster = false
  let signalStarted = () => {}
  let releaseRoster = () => {}
  const rosterStarted = new Promise<void>((resolve) => { signalStarted = resolve })
  const rosterHeld = new Promise<void>((resolve) => { releaseRoster = resolve })
  const observer = createGitHubAdapter({
    token: 'worker-token', owner: github.owner, repo: github.repo, branch: 'main', treeTtlMs: 0,
    fetchFn: async (url, init) => {
      const hold = holdNextRoster && new URL(String(url)).pathname.endsWith('/collaborators')
      if (hold) holdNextRoster = false
      const response = await github.fetch(url, init)
      if (hold) {
        signalStarted()
        await rosterHeld
      }
      return response
    },
    cache: createBlobCache({ persist: false }), sleep: async () => {},
  })
  await loadWrapped(observer)
  expect((await observer.getWrappedTrophies())?.awards.some(({ id }) => id === 'comeback')).toBe(false)
  holdNextRoster = true
  const staleRoster = observer.listMembers()
  try {
    await rosterStarted
    delete github.users['leader-token']
    await observer.recordWrappedViews({ [weekWithBabbelaar]: reopenedAt }, await openingProof(adapter()))
    expect(github.json(ledgerPath)).toMatchObject({ comebackWinners: { [weekWithBabbelaar]: { bob: week51Window } } })
  } finally { releaseRoster() }
  await staleRoster
  await observer.listMembers()
  await observer.listStudyHistory(true)
  expect((await observer.getWrappedTrophies(true))?.awards.find(({ id }) => id === 'comeback')?.winner.login).toBe('bob')
  expect(github.json(ledgerPath)).toMatchObject({ comebackWinners: { [weekWithBabbelaar]: { bob: week51Window } } })
})

it('reconfirms an eligible winner when the old confirmation used an invalid local week window', async () => {
  vi.mocked(Date.now).mockReturnValue(Date.parse('2026-12-21T08:00:00Z'))
  const { github, adapter } = fixture()
  github.putRaw('workspace.json', JSON.stringify({ ...(github.json('workspace.json') as Record<string, unknown>), timeZone: 'UTC' }))
  github.putRaw('entries/bob/2026-12.json', JSON.stringify([awardEntry('bob', 4), awardEntry('bob', 18)]))
  github.putRaw(ledgerPath, JSON.stringify({ weeks: {}, memberships: { bob: admission('2026-12-13T23:30:00.000Z') },
    comebackWinners: { [weekWithBabbelaar]: { bob: week51Window } } }))
  const worker = adapter()
  await loadWrapped(worker)
  expect((await worker.getLifetimeWrappedAwards())[weekWithBabbelaar]?.bob).toBeUndefined()
  await worker.recordWrappedViews({ [weekWithBabbelaar]: '2026-12-21T08:00:00.000Z' }, await openingProof(worker, 'UTC'))
  expect(github.json(ledgerPath)).toMatchObject({
    comebackWinners: { [weekWithBabbelaar]: { bob: { start: '2026-12-14T00:00:00.000Z', end: '2026-12-21T00:00:00.000Z' } } },
  })
  await worker.listStudyHistory(true)
  expect((await worker.getLifetimeWrappedAwards())[weekWithBabbelaar]?.bob).toContain('comeback')
})

it('rechecks Comeback membership before recording a verified opening on a changed branch', async () => {
  vi.mocked(Date.now).mockReturnValue(Date.parse('2026-12-21T06:00:00Z'))
  const { github, adapter } = fixture()
  github.putRaw('entries/bob/2026-12.json', JSON.stringify([awardEntry('bob', 4), awardEntry('bob', 18)]))
  github.putRaw(preference, JSON.stringify({ favoriteProjectIds: [], wrappedViews: { [weekWithBabbelaar]: null } }))
  github.putRaw(ledgerPath, JSON.stringify({ weeks: {}, memberships: { bob: admission('2026-11-16T00:00:00.000Z') } }))
  const observer = adapter()
  await loadWrapped(observer)
  const staleProof = await openingProof(observer)
  const updated = { weeks: {}, memberships: { bob: admission('2026-12-15T00:00:00.000Z') } }
  github.beforeRefUpdate = () => {
    github.beforeRefUpdate = null
    github.putRaw(ledgerPath, JSON.stringify(updated))
  }
  await expect(observer.recordWrappedViews({ [weekWithBabbelaar]: reopenedAt }, staleProof)).rejects.toMatchObject({ kind: 'conflict' })
  expect(github.json(preference)).not.toHaveProperty('wrappedVerifiedViewsV2')
  await observer.recordWrappedViews({ [weekWithBabbelaar]: reopenedAt }, await openingProof(observer))
  expect(github.json(ledgerPath)).toMatchObject({ memberships: updated.memberships })
  expect(github.json(ledgerPath)).not.toHaveProperty('comebackWinners')
  await observer.listStudyHistory(true)
  expect((await observer.getWrappedTrophies(true))?.awards.some(({ id }) => id === 'comeback')).toBe(false)
})

it('leaves both the opening and awards untouched when the roster changes during verification', async () => {
  vi.mocked(Date.now).mockReturnValue(Date.parse('2026-12-21T06:00:00Z'))
  const { github, adapter } = fixture()
  github.putRaw('entries/bob/2026-12.json', JSON.stringify([awardEntry('bob', 10), awardEntry('bob', 15, 'two words')]))
  github.putRaw('entries/carol/2026-12.json', JSON.stringify([awardEntry('carol', 16)]))
  github.putRaw(ledgerPath, JSON.stringify({ weeks: {} }))
  const ledgerVersion = github.files.get(ledgerPath)!.sha
  const proof = await openingProof(adapter())
  let markReading = () => {}
  let releaseRead = () => {}
  const started = new Promise<void>((resolve) => { markReading = resolve })
  const held = new Promise<void>((resolve) => { releaseRead = resolve })
  const winner = adapter('worker-token', 0, async (url) => {
    if (!url.endsWith(`/git/blobs/${ledgerVersion}`)) return
    markReading()
    await held
  })
  await loadWrapped(winner)
  const opening = winner.recordWrappedViews({ [weekWithBabbelaar]: reopenedAt }, proof)
  try {
    await Promise.race([started, opening.then(() => { throw new Error('Expected the opening to read the ledger') })])
    delete github.users['owner-token']
    delete github.users['leader-token']
    await winner.listMembers()
    expect(winner.getWrappedTrophyMembers()?.size).toBe(1)
  } finally { releaseRead() }
  await expect(opening).rejects.toMatchObject({ kind: 'conflict' })
  expect(github.files.has(preference)).toBe(false)
  expect(github.json(ledgerPath)).toEqual({ weeks: {} })
})

it('does not publish an early weekly snapshot when fresh workspace verification denies access', async () => {
  const { github, adapter } = fixture()
  github.putRaw('entries/carol/2026-12.json', JSON.stringify([awardEntry('carol', 3), awardEntry('carol', 10)]))
  github.putRaw('preferences/carol.json', JSON.stringify({ wrappedViews: { [latest]: opened } }))
  const observer = adapter()
  await loadWrapped(observer)
  github.privateRepo = false
  const onVerified = vi.fn()
  await expect(observer.getWrappedTrophies(true, onVerified)).rejects.toMatchObject({ kind: 'publicRepo' })
  expect(onVerified).not.toHaveBeenCalled()
  expect(github.files.has(ledgerPath)).toBe(false)
})

it('excludes a marker removed before fresh-head validation from both weekly results and the ledger', async () => {
  const { github, adapter } = fixture()
  const marker = 'preferences/carol.json'
  github.putRaw('entries/carol/2026-12.json', JSON.stringify([awardEntry('carol', 3), awardEntry('carol', 10)]))
  github.putRaw(marker, JSON.stringify({ wrappedViews: { [latest]: opened } }))
  let removeOnFreshHead = false
  const observer = adapter('worker-token', 0, async (url) => {
    if (!removeOnFreshHead || !url.endsWith('/git/ref/heads/main')) return
    removeOnFreshHead = false
    github.putRaw(marker, JSON.stringify({ wrappedViews: {} }))
  })
  await loadWrapped(observer)
  removeOnFreshHead = true
  const onVerified = vi.fn()
  await expect(observer.getWrappedTrophies(true, onVerified)).resolves.toMatchObject({ awards: [], viewed: [] })
  expect(removeOnFreshHead).toBe(false)
  expect(onVerified).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ awards: [], viewed: [] }))
  expect(github.files.has(ledgerPath)).toBe(false)
})

it('discards the first weekly result when a conflicting marker change cannot be revalidated', async () => {
  const { github, adapter } = fixture()
  const marker = 'preferences/carol.json'
  github.putRaw('entries/carol/2026-12.json', JSON.stringify([awardEntry('carol', 3), awardEntry('carol', 10)]))
  github.putRaw(marker, JSON.stringify({ wrappedViews: { [latest]: opened } }))
  let markerRemoved = false
  let retryFailed = false
  let releaseRef = () => {}
  let signalRetry = () => {}
  const heldRef = new Promise<void>((resolve) => { releaseRef = resolve })
  const retryStarted = new Promise<void>((resolve) => { signalRetry = resolve })
  const observer = adapter('worker-token', 0, async (url) => {
    if (!markerRemoved || !url.endsWith('/git/ref/heads/main')) return
    signalRetry()
    await heldRef
    retryFailed = true
    throw new Error('Synthetic head request failure')
  })
  await loadWrapped(observer)
  github.beforeRefUpdate = () => {
    github.beforeRefUpdate = null
    github.putRaw(marker, JSON.stringify({ wrappedViews: {} }))
    markerRemoved = true
  }
  const onVerified = vi.fn()
  const result = observer.getWrappedTrophies(true, onVerified)
  try {
    await Promise.race([retryStarted, result.then(() => { throw new Error('Expected a conflicting ref retry') })])
    expect(onVerified).toHaveBeenNthCalledWith(1, expect.objectContaining({ viewed: ['carol'] }))
    expect(onVerified).toHaveBeenLastCalledWith(expect.objectContaining({ awards: [], viewed: [] }))
  } finally {
    releaseRef()
  }
  await expect(result).resolves.toMatchObject({
    awards: [], viewed: [], confirmationPending: true,
  })
  expect(retryFailed).toBe(true)
  expect(github.files.has(ledgerPath)).toBe(false)
})

it('does not confirm a stale observed winner or replace an unreadable ledger', async () => {
  const { github, adapter } = fixture()
  const path = 'entries/carol/2026-12.json'
  const entries = JSON.stringify([awardEntry('carol', 3), awardEntry('carol', 10)])
  github.putRaw(path, entries)
  github.putRaw('preferences/carol.json', JSON.stringify({ wrappedViews: { [latest]: opened } }))
  const observer = adapter()
  await loadWrapped(observer)
  github.beforeRefUpdate = () => {
    github.beforeRefUpdate = null
    github.putRaw(path, '[]')
  }
  await expect(observer.getWrappedTrophies(true)).resolves.toMatchObject({ confirmationPending: true })
  expect(github.files.has(ledgerPath)).toBe(false)
  github.putRaw(path, entries)
  github.putRaw(ledgerPath, JSON.stringify({ weeks: { [latest]: { carol: true } } }))
  await observer.listStudyHistory(true)
  await expect(observer.getWrappedTrophies(true)).resolves.toMatchObject({ viewed: ['carol'] })
  await expect(observer.getLifetimeWrappedAwards()).resolves.toEqual({})
  expect(github.json(ledgerPath)).toEqual({ weeks: { [latest]: { carol: true } } })
})

it('drops peer confirmation if the verified roster is lost during a conflict retry', async () => {
  const { github, adapter } = fixture()
  const carol = 'preferences/carol.json'
  github.putRaw('entries/carol/2026-12.json', JSON.stringify([awardEntry('carol', 3), awardEntry('carol', 10)]))
  github.putRaw(carol, JSON.stringify({ favoriteProjectIds: [], wrappedViews: { [latest]: opened } }))
  let newMarkerBlob: string | undefined
  let refreshed = false
  const observer = adapter('worker-token', 0, async (url) => {
    if (!newMarkerBlob || !url.endsWith(`/git/blobs/${newMarkerBlob}`)) return
    newMarkerBlob = undefined
    github.collaboratorsForbidden = true
    await observer.listMembers()
    refreshed = true
  })
  await loadWrapped(observer)
  expect(observer.canShowWrappedTrophies('Carol')).toBe(true)
  github.beforeRefUpdate = () => {
    github.beforeRefUpdate = null
    github.putRaw(carol, JSON.stringify({ favoriteProjectIds: ['physics'], wrappedViews: { [latest]: opened } }))
    newMarkerBlob = github.files.get(carol)?.sha
  }
  await expect(observer.getWrappedTrophies(true)).resolves.toBeNull()
  expect(refreshed).toBe(true)
  expect(github.files.has(ledgerPath)).toBe(false)
  expect(observer.canShowWrappedTrophies('carol')).toBe(false)
  expect(observer.canShowWrappedTrophies('Bob')).toBe(true)
})

it.each([true, false])('does not rescore an archived week on a cutoff conflict (changed scoring inputs: %s)', async (changed) => {
  const beforeRelease = '2026-12-21T05:59:59.000Z'
  vi.mocked(Date.now).mockReturnValue(Date.parse(beforeRelease))
  const { github, adapter } = fixture()
  const ledger = 'entries/bob/2026-12.json'
  github.putRaw(ledger, JSON.stringify([awardEntry('bob', 3), awardEntry('bob', 10)]))
  const winner = adapter()
  await loadWrapped(winner)
  const awards = (await winner.getWrappedTrophies())!.awards.map(({ id }) => id)
  expect(awards.length).toBeGreaterThan(0)
  github.beforeRefUpdate = () => {
    github.beforeRefUpdate = null
    vi.mocked(Date.now).mockReturnValue(Date.parse('2026-12-21T06:00:00Z'))
    if (changed) github.putRaw(ledger, JSON.stringify([awardEntry('bob', 3), awardEntry('bob', 11, 'changed after the cutoff')]))
    else github.putRaw('preferences/carol.json', JSON.stringify({ favoriteProjectIds: [] }))
  }
  await winner.recordWrappedViews({ [latest]: beforeRelease })
  expect(github.json(preference)).toMatchObject({ wrappedViews: { [latest]: beforeRelease } })
  expect(github.json(ledgerPath)).toEqual(changed ? undefined : { weeks: { [latest]: { bob: awards } } })
})
