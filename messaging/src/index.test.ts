// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Statement } from '../../messaging-core'
import { cleanupService, handle, type Env } from './index'

const origin = 'https://app.example'
const repo = 'study/sandbox'
const secondRepo = 'study/other-sandbox'
const branch = 'main'
const fakeToken = (digit: string) => `ghu_${digit.repeat(36)}`
const aliceKey = fakeToken('1')
const bobKey = fakeToken('2')
const otherKey = fakeToken('3')
const guestKey = fakeToken('4')
const viewer = (id: number, login: string, push = true) => ({ id, login, type: 'User', permissions: { push } })
const alice = viewer(101, 'alice')
const other = viewer(103, 'other')
const guest = viewer(104, 'guest', false)
let bob = viewer(102, 'bob')
let db: DatabaseSync
let env: Env
let current = 0
let slug: string
let privateRepo: boolean
let revoked: boolean
let branchPresent: boolean
const sqlArgs: unknown[][] = []

function prepare(sql: string, args: (string | number | null)[] = []): Statement {
  return {
    bind: (...params) => { sqlArgs.push(params); return prepare(sql, params) },
    first: async <Row>() => (db.prepare(sql).get(...args) ?? null) as Row | null,
    all: async <Row>() => ({ results: db.prepare(sql).all(...args) as Row[] }),
    run: async () => db.prepare(sql).run(...args),
  }
}

const github = vi.fn<typeof fetch>(async (url, init) => {
  const parsed = new URL(String(url))
  expect(parsed.origin).toBe('https://api.github.com')
  expect(init?.redirect).toBe('manual')
  expect(init?.cache).toBe('no-store')
  const token = new Headers(init?.headers).get('Authorization')
  const actors = new Map([[aliceKey, alice], [bobKey, bob], [otherKey, other], [guestKey, guest]])
  const actor = token?.startsWith('Bearer ') ? actors.get(token.slice(7)) : undefined
  if (!actor) return new Response(null, { status: 401 })
  if (parsed.pathname === '/user/installations') return Response.json({ installations: [
    { app_slug: slug, account: { login: 'study' }, repository_selection: 'selected', suspended_at: null },
  ] })
  if (parsed.pathname === '/user') return Response.json(actor)
  const target = [repo, secondRepo].find((name) => parsed.pathname === `/repos/${name}` || parsed.pathname.startsWith(`/repos/${name}/`))
  if (!target) throw new Error('Unexpected GitHub endpoint')
  if (parsed.pathname === `/repos/${target}`) return Response.json({ id: target === repo ? 501 : 502, full_name: target, private: privateRepo,
    permissions: { push: actor.permissions.push } })
  if (parsed.pathname.startsWith(`/repos/${target}/git/ref/heads/`)) return branchPresent
    ? Response.json({ ref: `refs/heads/${parsed.pathname.split('/heads/')[1]}`, object: { type: 'commit' } })
    : new Response(null, { status: 404 })
  if (parsed.pathname === `/repos/${target}/collaborators`) return Response.json([alice, ...(revoked ? [] : [bob]), other, guest])
  throw new Error('Unexpected GitHub endpoint')
})

function request(path: string, credential?: string, data?: unknown, requestOrigin = origin, method?: string) {
  return handle(new Request(`${env.SERVICE_ORIGIN}/api/messages/${path}`, {
    method: method ?? (data === undefined ? 'GET' : 'POST'),
    headers: { Origin: requestOrigin, ...(credential ? { Authorization: `Bearer ${credential}` } : {}),
      ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data),
  }), env, github, () => current)
}

function exchange(secret: string, ref = branch, target = repo) { return request('session', secret, { repo: target, branch: ref }) }
async function lease(secret: string, ref = branch, target = repo): Promise<string> {
  const response = await exchange(secret, ref, target)
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('no-store')
  return (await response.json()).session
}
const send = (peer: string, text = 'Synthetic note\n\n' + 'Long synthetic paragraph. '.repeat(40).trimEnd()) =>
  ({ id: randomUUID(), peer, text, attemptedAt: current })

beforeEach(() => {
  db = new DatabaseSync(':memory:')
  db.function('unixepoch', (precision) => {
    expect(precision).toBe('subsec')
    return (current + 0.25) / 1000
  })
  db.exec(readFileSync(new URL('../migrations/0001_messages.sql', import.meta.url), 'utf8'))
  db.exec(readFileSync(new URL('../migrations/0002_binding.sql', import.meta.url), 'utf8'))
  db.exec("INSERT INTO messaging_binding VALUES (1, 'https://service.example')")
  const allowed = { limit: async () => ({ success: true }) }
  env = { DB: { prepare }, APP_ORIGIN: origin, SERVICE_ORIGIN: 'https://service.example', MESSAGING_ENABLED: 'true',
    GITHUB_APP_SLUG: 'workaddict-study', AUTH_INGRESS: allowed, INGRESS: allowed,
    SESSION_SIGNING_KEY: 'a'.repeat(64), WORKSPACES: JSON.stringify([
      { repo, branch, id: 501 }, { repo, branch: 'other-branch', id: 501 }, { repo: secondRepo, branch, id: 502 },
    ]) }
  current = Date.now()
  privateRepo = true
  slug = 'workaddict-study'
  revoked = false
  branchPresent = true
  bob = viewer(102, 'bob')
  github.mockClear()
  sqlArgs.length = 0
})
afterEach(() => db.close())

describe('GitHub App messaging service', () => {
  it('only exchanges App credentials from the configured origin and verifies the App, private repository and writable roster', async () => {
    const preflight = await request('session', undefined, undefined, origin, 'OPTIONS')
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe(origin)
    expect((await request('session', aliceKey, { repo, branch }, 'https://other.example')).headers.has('access-control-allow-origin')).toBe(false)
    expect((await exchange(`wdm_test_${'a'.repeat(64)}`)).status).toBe(401)
    expect((await request('thread', aliceKey, send('bob'))).status).toBe(401)
    expect((await exchange(aliceKey, 'no-such-workspace')).status).toBe(403)
    expect((await request('session', aliceKey, { repo, branch, sender: 'bob' })).status).toBe(400)
    expect(github).not.toHaveBeenCalled()
    expect((await exchange(fakeToken('9'))).status).toBe(401)
    expect((await exchange(guestKey)).status).toBe(403)
    slug = 'not-the-study-app'
    expect((await exchange(aliceKey)).status).toBe(403)
    slug = 'workaddict-study'
    privateRepo = false
    expect((await exchange(aliceKey)).status).toBe(403)
    privateRepo = true
    env.WORKSPACES = JSON.stringify([{ repo, branch, id: 502 }])
    expect((await exchange(aliceKey)).status).toBe(403)
  })

  it('authenticates two accounts, deduplicates sends, isolates repositories and branches, and protects receipts', async () => {
    const owner = await lease(aliceKey)
    const worker = await lease(bobKey)
    const outsider = await lease(otherKey)
    const otherBranch = await lease(aliceKey, 'other-branch')
    const otherRepository = await lease(bobKey, branch, secondRepo)
    expect(github).toHaveBeenCalledTimes(25)
    const message = send('bob')
    expect((await request('thread', owner, { ...message, sender: 'other' })).status).toBe(400)
    expect((await request('thread', owner, send('guest'))).status).toBe(404)
    expect(await (await request('thread', owner, message)).json()).toMatchObject({ sender: 'alice', recipient: 'bob', body: message.text })
    expect((await request('thread', owner, message)).status).toBe(200)
    expect(await (await request('thread?peer=bob', otherBranch)).json()).toEqual({ messages: [] })
    expect(await (await request('thread?peer=alice', otherRepository)).json()).toEqual({ messages: [] })
    expect(await (await request('thread?peer=bob', outsider)).json()).toEqual({ messages: [] })
    const reply = { ...send('alice', 'Synthetic reply'), replyTo: message.id }
    expect((await request('thread', outsider, reply)).status).toBe(409)
    expect((await request('thread', otherRepository, reply)).status).toBe(409)
    expect(await (await request('thread?peer=alice', worker)).json()).toMatchObject({ messages: [{ id: message.id, unread: 1 }] })
    expect(await (await request('inbox', worker)).json()).toMatchObject({ login: 'bob', peers: [{ login: 'alice', unread: 1 }, { login: 'other', unread: 0 }] })
    await request('read', outsider, { peer: 'alice', ids: [message.id] })
    await request('read', otherRepository, { peer: 'alice', ids: [message.id] })
    expect(await (await request('thread?peer=alice', worker)).json()).toMatchObject({ messages: [{ unread: 1 }] })
    await request('read', worker, { peer: 'alice', ids: [message.id] })
    expect(await (await request('thread?peer=alice', worker)).json()).toMatchObject({ messages: [{ unread: 0 }] })
    expect((await request('thread', worker, reply)).status).toBe(200)
    expect(await (await request('thread?peer=bob', owner)).json()).toMatchObject({
      messages: expect.arrayContaining([expect.objectContaining({ id: reply.id, sender: 'bob', unread: 1 })]),
    })
    expect(github).toHaveBeenCalledTimes(25)
    expect(JSON.stringify(sqlArgs)).not.toContain('ghu_')
    expect(JSON.stringify(sqlArgs)).not.toContain('study-msg-v1')
    const stored = db.prepare('SELECT sender, recipient FROM messages ORDER BY sender').all()
    expect(stored).toEqual([{ sender: '101', recipient: '102' }, { sender: '102', recipient: '101' }])
    const expiry = Number(db.prepare('SELECT MAX(expires_at) AS expires_at FROM messages').get()?.expires_at)
    current += 7 * 86_400_000 - 1
    expect(expiry).toBe(current + 1)
    const renewedWorker = await lease(bobKey)
    expect((await (await request('thread?peer=alice', renewedWorker)).json()).messages).toHaveLength(2)
    current += 1
    expect(await (await request('thread?peer=alice', renewedWorker)).json()).toEqual({ messages: [] })
    await cleanupService(env, expiry)
    expect(db.prepare('SELECT count(*) AS total FROM messages').get()?.total).toBe(0)
  })

  it('accepts GitHub display casing for an eligible peer without trusting it as an identity', async () => {
    bob = viewer(102, 'MiXeD-Bob')
    const owner = await lease(aliceKey)
    const worker = await lease(bobKey)
    const empty = await request('thread?peer=MiXeD-Bob', owner)
    expect(empty.status).toBe(200)
    expect(await empty.json()).toEqual({ messages: [] })
    expect((await request('thread?peer=ALICE', owner)).status).toBe(400)
    expect((await request('thread?peer=GuEsT', owner)).status).toBe(404)
    expect((await request('thread?peer=%E2%84%AA', owner)).status).toBe(400)

    const message = send('MiXeD-Bob')
    const sent = await request('thread', owner, message)
    expect(sent.status).toBe(200)
    expect(await sent.json()).toMatchObject({ sender: 'alice', recipient: 'mixed-bob' })
    expect(await (await request('thread?peer=ALICE', worker)).json()).toMatchObject({ messages: [{ id: message.id, unread: 1 }] })
    expect(await (await request('inbox', worker)).json()).toMatchObject({
      peers: [{ login: 'alice', unread: 1 }, { login: 'other', unread: 0 }],
    })
    expect((await request('read', worker, { peer: 'ALICE', ids: [message.id] })).ok).toBe(true)
    expect(await (await request('inbox', worker)).json()).toMatchObject({
      peers: [{ login: 'alice', unread: 0 }, { login: 'other', unread: 0 }],
    })

    current += 1
    const reply = { ...send('ALICE', 'Synthetic reply'), replyTo: message.id }
    expect((await request('thread', worker, reply)).status).toBe(200)
    expect(await (await request('thread?peer=MiXeD-Bob', owner)).json()).toMatchObject({
      messages: [{ id: message.id, unread: 0 }, { id: reply.id, replyTo: message.id, unread: 1 }],
    })
  })

  it('rejects tampered, expired and disabled leases; rechecks revocation and preserves stable GitHub IDs on rename', async () => {
    const owner = await lease(aliceKey)
    const worker = await lease(bobKey)
    const message = send('bob', 'Stable ID')
    expect((await request('thread', owner, message)).status).toBe(200)
    const [prefix, packet, signature] = worker.split('.')
    const changed = `${prefix}.${packet}.${signature![0] === 'A' ? 'B' : 'A'}${signature!.slice(1)}`
    expect((await request('inbox', changed)).status).toBe(401)
    env.MESSAGING_ENABLED = 'false'
    expect((await request('inbox', worker)).status).toBe(503)
    env.MESSAGING_ENABLED = 'true'
    current += 61_000
    revoked = true
    expect((await request('inbox', worker)).status).toBe(401)
    expect((await exchange(bobKey)).status).toBe(403)
    const renewedOwner = await lease(aliceKey)
    expect((await request('thread?peer=bob', renewedOwner)).status).toBe(404)
    revoked = false
    bob = viewer(102, 'new-bob')
    const renewedWorker = await lease(bobKey)
    expect(await (await request('thread?peer=alice', renewedWorker)).json()).toMatchObject({ messages: [{ id: message.id, recipient: 'new-bob' }] })
  })

  it('leaves the database untouched during cleanup when both the service origin and binding marker are absent', async () => {
    const owner = await lease(aliceKey)
    expect((await request('thread', owner, send('bob'))).status).toBe(200)
    db.prepare('DELETE FROM messaging_binding').run()
    Reflect.deleteProperty(env, 'SERVICE_ORIGIN')
    await cleanupService(env, current + 8 * 86_400_000)
    expect(db.prepare('SELECT count(*) AS total FROM messages').get()?.total).toBe(1)
  })

  it('rejects deleted refs, reused leases across service origins, and a mismatched D1 binding even in scheduled cleanup', async () => {
    const owner = await lease(aliceKey)
    expect((await request('thread', owner, send('bob'))).status).toBe(200)
    db.prepare('UPDATE messaging_binding SET service_origin = ?').run('https://another-service.example')
    expect((await request('inbox', owner)).status).toBe(503)
    env.SERVICE_ORIGIN = 'https://another-service.example'
    expect((await request('inbox', owner)).status).toBe(401)
    env.SERVICE_ORIGIN = 'https://service.example'
    await cleanupService(env, current + 8 * 86_400_000)
    expect(db.prepare('SELECT count(*) AS total FROM messages').get()?.total).toBe(1)
    db.prepare('UPDATE messaging_binding SET service_origin = ?').run(env.SERVICE_ORIGIN)
    branchPresent = false
    expect((await exchange(aliceKey)).status).toBe(403)
    current += 61_000
    expect((await request('inbox', owner)).status).toBe(401)
  })

  it('uses the Workers-compatible redirect mode and fails closed on a GitHub redirect', async () => {
    github.mockImplementationOnce(async (_url, init) => {
      expect(init?.redirect).toBe('manual')
      return new Response(null, { status: 307, headers: { Location: 'https://other.example/redirected' } })
    })
    expect(await (await exchange(aliceKey)).json()).toEqual({ error: 'unavailable' })
    expect(github).toHaveBeenCalledTimes(1)
  })

  it('treats a secondary-limit 403 as backoff, not revoked access', async () => {
    github.mockResolvedValueOnce(Response.json({ message: 'You have exceeded a secondary rate limit.' }, { status: 403 }))
    const throttled = await exchange(aliceKey)
    expect(throttled.status).toBe(429)
    expect(throttled.headers.get('retry-after')).toBe('60')
    expect(await throttled.json()).toEqual({ error: 'slow_down' })
    github.mockResolvedValueOnce(Response.json({ message: 'Resource not accessible' }, { status: 403 }))
    expect((await exchange(aliceKey)).status).toBe(403)
  })
})
