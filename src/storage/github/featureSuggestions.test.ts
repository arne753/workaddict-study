import { rankSuggestions, type FeatureSuggestion, type SuggestionReaction } from '../../domain/featureSuggestions'
import { createBlobCache } from './blobCache'
import { FakeGitHub } from './fakeGitHub'
import { createGitHubAdapter } from './githubAdapter'

const path = 'suggestions.json'

async function setup(repository = 'synthetic') {
  const github = new FakeGitHub('team', repository)
  github.users = { 'owner-token': 'alice', 'worker-token': 'BOB', 'manager-token': 'carol' }
  github.admins.add('alice')
  github.putRaw('tracker.json', JSON.stringify({ schemaVersion: 1, createdAt: '2026-12-01T10:00:00Z' }))
  github.putRaw('workspace.json', JSON.stringify({ projects: [], tags: [] }))
  github.putRaw('roles.json', JSON.stringify({ roles: { carol: 'manager' } }))
  const client = (token: string, treeTtlMs = 0, fetchFn = github.fetch) => createGitHubAdapter({
    token, owner: github.owner, repo: github.repo, branch: 'main', fetchFn,
    cache: createBlobCache({ persist: false }), sleep: async () => {}, treeTtlMs,
  })
  const owner = client('owner-token')
  const worker = client('worker-token')
  const manager = client('manager-token')
  const otherDevice = client('worker-token')
  await Promise.all([owner.init(), worker.init(), manager.init(), otherDevice.init()])
  return { github, owner, worker, manager, otherDevice, client }
}

it('keeps the file optional and enforces one active suggestion across devices', async () => {
  const { github, worker, otherDevice } = await setup()
  await expect(worker.getFeatureSuggestions()).resolves.toEqual({ active: [], revision: '' })
  expect(github.files.has(path)).toBe(false)
  await expect(worker.addFeatureSuggestion('   ', 'Details')).rejects.toMatchObject({ kind: 'invalid' })
  await expect(worker.addFeatureSuggestion('Name', '   ')).rejects.toMatchObject({ kind: 'invalid' })
  await expect(worker.addFeatureSuggestion('a'.repeat(101), 'Details')).rejects.toMatchObject({ kind: 'invalid' })
  const simultaneous = await Promise.allSettled([
    worker.addFeatureSuggestion('  Calendar notes  ', '  Keep notes next to study blocks.  '),
    otherDevice.addFeatureSuggestion('  Calendar notes  ', '  Keep notes next to study blocks.  '),
  ])
  expect(simultaneous.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
  expect(simultaneous.find((result) => result.status === 'rejected')).toMatchObject({ reason: { kind: 'suggestionLimit' } })
  expect((await otherDevice.getFeatureSuggestions()).active).toMatchObject([
    { name: 'Calendar notes', description: 'Keep notes next to study blocks.', author: 'bob', votes: {} },
  ])
  await expect(worker.addFeatureSuggestion('Weekly target', 'Show an optional target.')).rejects.toMatchObject({ kind: 'suggestionLimit' })
  await expect((await setup('another-synthetic')).worker.getFeatureSuggestions()).resolves.toEqual({ active: [], revision: '' })
})

it('reapplies concurrent first proposals and votes without dropping people or unrelated fields', async () => {
  const { github, owner, worker, manager } = await setup()
  await Promise.all([
    worker.addFeatureSuggestion('Weekly target', 'Show an optional target.'),
    manager.addFeatureSuggestion('Quick filter', 'Pin an active subject.'),
  ])
  const { active } = await owner.getFeatureSuggestions()
  expect(active.map(({ author }) => author).sort()).toEqual(['bob', 'carol'])
  const id = active[0]!.id
  github.putRaw(path, JSON.stringify({ active: active.map((item) => ({ ...item, extension: true })), extension: 'keep' }))
  const writes = github.count('PUT /repos/team/synthetic/contents/suggestions.json')
  await Promise.all([
    worker.setFeatureSuggestionVote(id, 'support'),
    manager.setFeatureSuggestionVote(id, 'neutral'),
    owner.setFeatureSuggestionVote(id, 'against'),
  ])
  expect(github.count('PUT /repos/team/synthetic/contents/suggestions.json') - writes).toBeGreaterThan(3)
  expect(github.json(path)).toMatchObject({
    extension: 'keep',
    active: [{ id, extension: true, votes: { bob: 'support', carol: 'neutral', alice: 'against' } }, { votes: {} }],
  })
  await worker.setFeatureSuggestionVote(id, 'against')
  expect((await owner.getFeatureSuggestions()).active[0]!.votes).toEqual({ bob: 'against', carol: 'neutral', alice: 'against' })
  await worker.setFeatureSuggestionVote(id, null)
  expect((await owner.getFeatureSuggestions()).active[0]!.votes).toEqual({ carol: 'neutral', alice: 'against' })
  await expect(worker.setFeatureSuggestionVote(id, 'other' as SuggestionReaction)).rejects.toMatchObject({ kind: 'invalid' })
})

it('requires a fresh owner check, opens slots on completion and deletion, and never restores a closed suggestion', async () => {
  const { github, owner, worker, manager } = await setup()
  const [first] = await worker.addFeatureSuggestion('Calendar notes', 'Put notes near study blocks.')
  if (!first) throw new Error('Expected a proposal')
  await expect(worker.closeFeatureSuggestion(first.id, 'complete')).rejects.toMatchObject({ kind: 'forbiddenRole' })
  await expect(manager.closeFeatureSuggestion(first.id, 'delete')).rejects.toMatchObject({ kind: 'forbiddenRole' })
  expect(await owner.getAccess()).toMatchObject({ owner: true })
  github.admins.delete('alice')
  await expect(owner.closeFeatureSuggestion(first.id, 'complete')).rejects.toMatchObject({ kind: 'forbiddenRole' })
  github.admins.add('alice')

  await owner.closeFeatureSuggestion(first.id, 'complete')
  await expect(worker.getFeatureSuggestions()).resolves.toMatchObject({ active: [] })
  await expect(worker.setFeatureSuggestionVote(first.id, 'support')).rejects.toMatchObject({ kind: 'suggestionClosed' })
  const [second] = await worker.addFeatureSuggestion('Quick filter', 'Pin an active subject.')
  await owner.closeFeatureSuggestion(second!.id, 'delete')
  await expect(worker.addFeatureSuggestion('Better labels', 'Label each study block.')).resolves.toHaveLength(1)
  expect(github.messages).toContain('suggestions: complete')
  expect(github.messages).toContain('suggestions: delete')
})

it('rejects a vote racing a close without recreating the proposal', async () => {
  const { github, worker } = await setup()
  const [proposal] = await worker.addFeatureSuggestion('Study notes', 'Add context to sessions.')
  github.beforePut = () => {
    github.beforePut = null
    // The owner removed the proposal after the worker read its version.
    github.putRaw(path, JSON.stringify({ active: [] }))
  }
  await expect(worker.setFeatureSuggestionVote(proposal!.id, 'support')).rejects.toMatchObject({ kind: 'suggestionClosed' })
  expect(github.json(path)).toEqual({ active: [] })
})

it('reads the current branch even when an overlapping history request still uses a warm tree', async () => {
  const { owner, worker, client } = await setup()
  const [proposal] = await worker.addFeatureSuggestion('Study notes', 'Add context to sessions.')
  const observer = client('worker-token', 60_000)
  const before = await observer.getFeatureSuggestions()
  await owner.closeFeatureSuggestion(proposal!.id, 'complete')
  const after = await observer.getFeatureSuggestions(true)
  expect(after.active).toEqual([])
  expect(after.revision).not.toBe(before.revision)
  expect(await observer.listStudyHistory()).toMatchObject({ featureSuggestionsRevision: before.revision })
  expect(await observer.getFeatureSuggestions(true)).toEqual(after)
})

it('uses a separate head request when an in-flight read predates a board mutation', async () => {
  const { github, owner, worker, client } = await setup()
  const [proposal] = await worker.addFeatureSuggestion('Study notes', 'Add context to sessions.')
  let release!: () => void
  let captured!: () => void
  let hold = false
  const blocked = new Promise<void>((resolve) => { release = resolve })
  const reached = new Promise<void>((resolve) => { captured = resolve })
  const observer = client('worker-token', 0, async (input, init) => {
    const response = await github.fetch(input, init)
    if (hold && new URL(String(input)).pathname.endsWith('/git/ref/heads/main')) {
      hold = false
      captured()
      await blocked
    }
    return response
  })
  await observer.getFeatureSuggestions()
  hold = true
  const previous = observer.getFeatureSuggestions(true)
  await reached
  try {
    await owner.closeFeatureSuggestion(proposal!.id, 'complete')
    const current = observer.getFeatureSuggestions(true)
    release()
    await expect(current).resolves.toMatchObject({ active: [] })
  } finally {
    release()
    await previous
  }
})

it('ranks by net support then oldest submission and uses the ID when timestamps match', () => {
  const base = { name: 'Proposal', description: 'Details', author: 'bob', createdAt: '2026-12-01T10:00:00Z' }
  const suggestions: FeatureSuggestion[] = [
    { ...base, id: 'later', createdAt: '2026-12-02T10:00:00Z', votes: { carol: 'neutral' } },
    { ...base, id: 'z', votes: { bob: 'support', carol: 'against' } },
    { ...base, id: 'a', votes: {} },
    { ...base, id: 'favored', createdAt: '2026-12-03T10:00:00Z', votes: { alice: 'support' } },
    { ...base, id: 'opposed', votes: { bob: 'against' } },
  ]
  expect(rankSuggestions(suggestions).map(({ id }) => id)).toEqual(['favored', 'a', 'z', 'later', 'opposed'])
})
