import { afterEach, expect, it, vi } from 'vitest'
import { GITHUB_READ_TIMEOUT_MS, GitHubClient } from './client'

afterEach(() => vi.useRealTimers())

it('aborts a stalled read and lets a subsequent caller retry the same resource', async () => {
  vi.useFakeTimers()
  const fetchFn = vi.fn<typeof fetch>()
    .mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    }))
    .mockResolvedValueOnce(Response.json({ recovered: true }))
  const client = new GitHubClient({ token: 'synthetic', fetchFn })
  const path = '/repos/synthetic/study/git/blobs/old-month'
  const first = expect(client.get(path)).rejects.toMatchObject({ kind: 'timeout' })
  const second = expect(client.get(path)).rejects.toMatchObject({ kind: 'timeout' })
  await vi.advanceTimersByTimeAsync(GITHUB_READ_TIMEOUT_MS)
  await Promise.all([first, second])
  expect(fetchFn).toHaveBeenCalledTimes(1)
  expect(await client.get(path)).toEqual({ recovered: true })
  expect(fetchFn).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})

it('covers the response body and does not apply the read deadline to writes', async () => {
  vi.useFakeTimers()
  const fetchFn = vi.fn<typeof fetch>()
    .mockImplementationOnce(async (_url, init) => new Response(new ReadableStream({
      start(stream) {
        init?.signal?.addEventListener('abort', () => stream.error(new DOMException('Aborted', 'AbortError')))
      },
    })))
    .mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, GITHUB_READ_TIMEOUT_MS + 1))
      return Response.json({ written: true })
    })
  const client = new GitHubClient({ token: 'synthetic', fetchFn })
  const read = expect(client.get('/user')).rejects.toMatchObject({ kind: 'timeout' })
  const write = expect(client.request('PUT', '/repos/synthetic/study/contents/timer.json', {})).resolves.toEqual({ written: true })
  await vi.advanceTimersByTimeAsync(GITHUB_READ_TIMEOUT_MS + 1)
  await Promise.all([read, write])
  expect(fetchFn.mock.calls[1]?.[1]?.signal).toBeUndefined()
})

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
