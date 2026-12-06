import { afterEach, expect, it, vi } from 'vitest'
import { GitHubClient } from './client'

afterEach(() => vi.useRealTimers())

it('reuses the cached body for a conditional response without replacing auth metadata', async () => {
  const head = { object: { sha: 'first' } }
  const fetchFn = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json(head, { headers: { ETag: '"v1"', 'X-OAuth-Scopes': 'repo' } }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 304, headers: {
      'x-ratelimit-limit': '6000', 'x-ratelimit-remaining': '5153', 'x-ratelimit-used': '847',
      'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 60), 'x-ratelimit-resource': 'core',
    } }))
  const client = new GitHubClient({ token: 'synthetic', fetchFn })
  expect(await client.getConditional('/repos/study/data/git/ref/heads/main')).toEqual(head)
  expect(await client.getConditional('/repos/study/data/git/ref/heads/main')).toEqual(head)
  expect(new Headers(fetchFn.mock.calls[1]?.[1]?.headers).get('If-None-Match')).toBe('"v1"')
  expect(client.scopes).toEqual(['repo'])
  expect(client.usage.getSnapshot().quota).toMatchObject({ limit: 6000, remaining: 5153, used: 847 })
})

it('shares Retry-After across requests and resumes once the rate limit expires', async () => {
  vi.useFakeTimers()
  const fetchFn = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json(
        { message: 'Too many requests' },
        { status: 429, headers: { 'Retry-After': '20' } },
      ),
    )
    .mockResolvedValueOnce(Response.json({ ok: true }))
  const client = new GitHubClient({ token: 'synthetic', fetchFn })
  await expect(client.get('/user')).rejects.toMatchObject({ kind: 'rateLimit' })
  await expect(client.get('/repos/study/data')).rejects.toMatchObject({ kind: 'rateLimit' })
  expect(fetchFn).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(20_000)
  expect(await client.get('/repos/study/data')).toEqual({ ok: true })
})
