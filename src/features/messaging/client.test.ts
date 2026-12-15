import { afterEach, describe, expect, it, vi } from 'vitest'
import { sessionMessagingClient } from './client'

vi.mock('../../config/messaging', () => ({ configuredMessagingOrigin: () => 'https://messages.example' }))

const session = { token: `ghu_${'x'.repeat(36)}`, repo: 'fixture/workspace', branch: 'main' }
const savedLease = { session: `study-msg-v1.packet.${'x'.repeat(43)}`, login: 'owner', expiresInMs: 60_000 }

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('production messaging lease', () => {
  it('shares an exchange and reuses the lease until expiry', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) => Response.json(String(url).endsWith('/session')
      ? savedLease : String(url).includes('/thread?') ? { messages: [] } : { login: 'owner', peers: [] }))
    vi.stubGlobal('fetch', fetch)
    const client = sessionMessagingClient(session, 'owner')!
    await Promise.all([client.inbox(), client.thread('worker')])
    clock.mockReturnValue(59_999)
    await client.thread('worker')
    const exchanges = () => fetch.mock.calls.filter(([url]) => String(url).endsWith('/session')).length
    expect(exchanges()).toBe(1)
    clock.mockReturnValue(60_000)
    await client.inbox()
    expect(exchanges()).toBe(2)
  })

  it('shares the exchange cooldown from an HTTP-date Retry-After', async () => {
    const date = Date.parse('2026-12-15T08:00:00Z')
    vi.spyOn(Date, 'now').mockReturnValue(date)
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({}, {
      status: 503, headers: { 'Retry-After': new Date(date + 20_000).toUTCString() },
    }))
    vi.stubGlobal('fetch', fetch)
    const client = sessionMessagingClient(session, 'owner')!
    await expect(client.inbox()).rejects.toMatchObject({ status: 503, retryAfterMs: 20_000 })
    clock.mockReturnValue(10_000)
    await expect(client.thread('worker')).rejects.toMatchObject({ status: 503, retryAfterMs: 10_000 })
    expect(fetch).toHaveBeenCalledTimes(1)
    clock.mockReturnValue(20_000)
    await expect(client.inbox()).rejects.toMatchObject({ status: 503 })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('respects a read cooldown across inbox polls and conversation switches', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json(savedLease))
      .mockResolvedValueOnce(Response.json({}, { status: 429, headers: { 'Retry-After': '12' } }))
      .mockResolvedValueOnce(Response.json({ messages: [] }))
    vi.stubGlobal('fetch', fetch)
    const client = sessionMessagingClient(session, 'owner')!
    await expect(client.inbox()).rejects.toMatchObject({ status: 429, retryAfterMs: 12_000 })
    expect(client.pollDelay?.(4_000)).toBe(10_000)
    expect(client.pollDelay?.(20_000)).toBe(50_000)
    clock.mockReturnValue(4_000)
    await expect(client.thread('another')).rejects.toMatchObject({ status: 429, retryAfterMs: 8_000 })
    expect(fetch).toHaveBeenCalledTimes(2)
    clock.mockReturnValue(12_000)
    await expect(client.thread('another')).resolves.toEqual([])
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(client.pollDelay?.(4_000)).toBe(10_000)
    clock.mockReturnValue(600_000)
    expect(client.pollDelay?.(4_000)).toBe(4_000)
  })
})
