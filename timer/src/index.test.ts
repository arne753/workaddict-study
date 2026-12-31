// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { FakeGitHub } from '../../src/storage/github/fakeGitHub'
import worker, { TimerStop, type Env, type Storage } from './index'

const start = '2026-12-27T09:00:00.000Z'
const end = '2026-12-27T10:00:00.123Z'
const timer = { login: 'alice', id: 'one', start, projectId: null, description: '', tagIds: [] }
const path = 'timers/alice.json'
const month = 'entries/alice/2026-12.json'

function fixture() {
  const token = 'ghu_' + crypto.randomUUID().replaceAll('-', '')
  const github = new FakeGitHub()
  github.users[token] = 'alice'
  github.putRaw(path, JSON.stringify(timer))
  const workspace = { repo: 'team/data', branch: 'main', id: 7 }
  const stop = { id: crypto.randomUUID(), timerId: timer.id, start, end, description: 'synthetic' }
  const body = { workspace, actor: 'alice', stop }
  let state: Awaited<ReturnType<Storage['get']>>
  let wake = 0
  let fail = false
  const storage: Storage = {
    get: async () => state,
    transaction: async fn => {
      if (fail) throw Error()
      await fn({ put: async (_, s) => { state = structuredClone(s) }, setAlarm: storage.setAlarm })
    },
    setAlarm: async t => { wake = t },
    deleteAll: async () => { state = undefined },
  }
  const env: Env = {
    WORKSPACES: JSON.stringify([workspace]), STOP_KEY: crypto.randomUUID().replaceAll('-', '').repeat(2),
    INGRESS: { limit: async () => ({ success: true }) },
    STOPS: { idFromName: name => name, get: () => new TimerStop({ storage }, env) },
  }
  const request = async (data = body, page = 'https://arne753.github.io') => {
    const payload = JSON.stringify(data)
    return worker.fetch(new Request('https://workaddict-study-timer.arne753.workers.dev/stop', {
      method: 'POST', headers: { Origin: page, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
        'Content-Length': String(payload.length) }, body: payload,
    }), env)
  }
  let fault = ''
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (fault === 'offline') throw Error()
    if (fault === 'rate') return new Response('', { status: 429, headers: { 'Retry-After': '180' } })
    const response = await github.fetch(url, init)
    if (fault === 'lost' && init.method === 'PATCH') throw Error()
    if (url.endsWith('/repos/team/data') && response.ok) return Response.json({ ...await response.json(), id: 7 })
    return response
  })
  return { github, request, body, state: () => state, wake: () => wake, env,
    fault: (mode: string) => { fault = mode }, breakStorage: () => { fail = true },
    alarm: () => new TimerStop({ storage }, env).alarm(),
    read: (file: string) => JSON.parse(github.files.get(file)?.text ?? 'null') }
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('survives browser closure, duplicate delivery, object eviction and a Git conflict', async () => {
  const f = fixture()
  expect((await f.request()).status).toBe(202)
  expect(f.wake()).toBeGreaterThan(0)
  expect(f.read(path)).toEqual(timer)
  expect(Object.keys(f.state()!).sort()).toEqual(['attempt', 'ciphertext', 'expires', 'iv', 'status'])
  const count = f.github.log.length
  expect(await (await f.request()).text()).toBe('accepted')
  expect(f.github.log.length).toBe(count)
  f.github.beforeRefUpdate = () => { f.github.beforeRefUpdate = null; f.github.putRaw('other', 'true') }
  await f.alarm()
  expect(f.state()).toEqual({ status: 'saved', expires: expect.any(Number) })
  expect(f.read(path)).toBeNull()
  expect(f.read(month)).toEqual([expect.objectContaining({ id: timer.id, start, end, description: 'synthetic' })])
  expect(await (await f.request()).text()).toBe('saved')
  vi.useFakeTimers()
  vi.setSystemTime(f.wake())
  await f.alarm()
  expect(f.state()).toBeUndefined()
})

it('drains existing operations without accepting a new background stop', async () => {
  const prior = fixture()
  expect((await prior.request()).status).toBe(202)
  prior.env.DRAIN_ONLY = '1'
  expect(await (await prior.request()).text()).toBe('accepted')
  await prior.alarm()
  expect(await (await prior.request()).text()).toBe('saved')
  expect(prior.read(month)).toEqual([expect.objectContaining({ id: timer.id, end })])

  const later = fixture()
  later.env.DRAIN_ONLY = '1'
  expect((await later.request()).status).toBe(503)
  expect(later.state()).toBeUndefined()
  expect(later.wake()).toBe(0)
  expect(later.github.log).toHaveLength(0)
  expect(later.read(path)).toEqual(timer)
  delete later.env.DRAIN_ONLY
  expect((await later.request()).status).toBe(202)
})

it('recovers rate limits, offline writes and a lost PATCH acknowledgement without duplication', async () => {
  const f = fixture()
  await f.request()
  for (const mode of ['rate', 'offline', 'lost']) {
    f.fault(mode)
    await f.alarm()
    expect(f.state()?.status).toBe('accepted')
    if (mode === 'rate') expect(f.wake()).toBeGreaterThan(Date.now() + 175000)
  }
  f.fault('')
  await f.alarm()
  expect(f.state()?.status).toBe('saved')
  expect(f.read(month)).toHaveLength(1)
})

it('does not stop a replacement or accept a stale target', async () => {
  const f = fixture()
  f.body.stop.timerId = 'different'
  expect((await f.request()).status).toBe(409)
  f.body.stop.timerId = timer.id
  await f.request()
  f.github.putRaw(path, JSON.stringify({ ...timer, id: 'new' }))
  await f.alarm()
  expect(f.state()?.status).toBe('changed')
  expect(f.read(path).id).toBe('new')
  expect(f.read(month)).toBeNull()
})

it('rejects forged identities, wrong workspaces, public repos, missing push and failed persistence', async () => {
  const f = fixture()
  expect((await f.request(f.body, 'https://other.invalid')).status).toBe(403)
  expect((await f.request({ ...f.body, actor: 'bob' })).status).toBe(403)
  expect((await f.request({ ...f.body, workspace: { ...f.body.workspace, branch: 'other' } })).status).toBe(412)
  f.github.privateRepo = false
  expect((await f.request()).status).toBe(403)
  f.github.privateRepo = true
  f.github.push = false
  expect((await f.request()).status).toBe(403)
  f.github.push = true
  f.breakStorage()
  expect((await f.request()).status).toBe(503)
  expect(f.state()).toBeUndefined()
})

it.each([true, false])('revalidates owner permission at execution, revoked=%s', async revoked => {
  const f = fixture()
  f.github.putRaw('timers/bob.json', JSON.stringify({ ...timer, login: 'bob' }))
  const data = { ...f.body, stop: { ...f.body.stop, description: undefined, targetLogin: 'bob' } }
  expect((await f.request(data)).status).toBe(403)
  f.github.admins.add('alice')
  expect((await f.request(data)).status).toBe(202)
  if (revoked) f.github.admins.clear()
  else {
    f.fault('lost')
    await f.alarm()
    f.fault('')
  }
  await f.alarm()
  expect(f.state()?.status).toBe(revoked ? 'failed' : 'saved')
  expect(f.read('entries/bob/2026-12.json')?.[0]?.stoppedBy).toBe(revoked ? undefined : 'alice')
  expect(f.read(path)).toEqual(timer)
})

it('drops encrypted work at the hard deadline without touching GitHub', async () => {
  const f = fixture()
  await f.request()
  vi.useFakeTimers()
  vi.setSystemTime(f.state()!.expires)
  await f.alarm()
  expect(f.state()).toEqual({ status: 'failed', expires: expect.any(Number) })
  expect(f.read(path)).toEqual(timer)
})
