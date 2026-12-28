import { afterEach, expect, it, vi } from 'vitest'
import { cloudStop } from './cloudStop'

vi.mock('../../config/messaging', () => ({ MESSAGING_APP_ORIGIN: window.location.origin }))
vi.mock('../../config/timer', () => ({ timerOrigin: () => 'https://timer.invalid' }))

const session = { mode: 'github', repo: 'synthetic/data', branch: 'test', token: 'ghu_' + crypto.randomUUID() } as const
const stop = { timerId: 'original', id: crypto.randomUUID(), start: new Date(0).toISOString(), end: new Date(1000).toISOString() }
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('only confirms a committed receipt, bounds checks, and sends the identical request via keepalive', async () => {
  vi.useFakeTimers()
  const accepted = vi.fn()
  const post = vi.fn<(url: string, init: RequestInit) => Promise<Response>>().mockImplementation(async () => new Response('accepted', { status: 202 }))
  vi.stubGlobal('fetch', post)
  const pending = cloudStop(session, 'alice', stop, accepted)
  await vi.runAllTimersAsync()
  expect(await pending).toBe('delayed')
  expect(accepted).toHaveBeenCalledOnce()
  expect(post).toHaveBeenCalledTimes(6)
  expect(post).toHaveBeenCalledWith('https://timer.invalid/stop', expect.objectContaining({ keepalive: true, redirect: 'error' }))
  expect(post.mock.calls[0]![1].body).toEqual(post.mock.calls[5]![1].body)
})

it('preserves accepted state through outages and surfaces explicit role and credential rejection', async () => {
  const post = vi.fn().mockRejectedValueOnce(Error()).mockRejectedValueOnce(Error())
    .mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValueOnce(new Response(null, { status: 403 }))
  vi.stubGlobal('fetch', post)
  const accepted = vi.fn()
  const recover = () => cloudStop(session, 'alice', { ...stop, accepted: true }, accepted)
  await expect(cloudStop(session, 'alice', stop, accepted)).rejects.toMatchObject({ kind: 'network' })
  expect(await recover()).toBe('delayed')
  await expect(recover()).rejects.toMatchObject({ kind: 'auth' })
  await expect(recover()).rejects.toMatchObject({ kind: 'forbidden' })
  expect(accepted).not.toHaveBeenCalled()
})
