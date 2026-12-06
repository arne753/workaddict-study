import { GitHubApiUsageTracker, rateLimitNotice } from './apiUsage'

const now = Date.parse('2026-10-28T15:00:00Z')
const reset = (now + 30 * 60_000) / 1000
const quotaHeaders = new Headers({
  'x-ratelimit-resource': 'core',
  'x-ratelimit-limit': '6000',
  'x-ratelimit-used': '847',
  'x-ratelimit-remaining': '5153',
  'x-ratelimit-reset': String(reset),
})

it('accepts core headers and retains the most recent reliable quota', () => {
  const usage = new GitHubApiUsageTracker()
  const subscribe = vi.fn()
  const unsubscribe = usage.subscribe(subscribe)
  usage.observe(new Headers(), now)
  expect(usage.getSnapshot()).toEqual({})
  usage.observe(quotaHeaders, now)
  expect(usage.getSnapshot().quota).toEqual({ limit: 6000, remaining: 5153, used: 847, resetAt: reset * 1000, observedAt: now })

  const nonCore = new Headers(quotaHeaders)
  nonCore.set('x-ratelimit-resource', 'search')
  usage.observe(nonCore, now + 1)
  const older = new Headers(quotaHeaders)
  older.set('x-ratelimit-remaining', '5180')
  usage.observe(older, now + 2)
  const malformed = new Headers(quotaHeaders)
  malformed.set('x-ratelimit-reset', 'invalid')
  usage.observe(malformed, now + 3)
  expect(subscribe).toHaveBeenCalledTimes(1)

  unsubscribe()
  const next = new Headers(quotaHeaders)
  next.delete('x-ratelimit-used')
  next.delete('x-ratelimit-resource')
  next.set('x-ratelimit-remaining', '5999')
  next.set('x-ratelimit-reset', String(reset + 3600))
  usage.observe(next, now + 2_000_000)
  expect(usage.getSnapshot().quota).toMatchObject({ used: 1, remaining: 5999, resetAt: (reset + 3600) * 1000 })
  expect(subscribe).toHaveBeenCalledTimes(1)
})

it('distinguishes primary exhaustion, secondary throttling and unknown limits', () => {
  const headers = new Headers(quotaHeaders)
  expect(rateLimitNotice(403, headers, 'Forbidden', now)).toBeUndefined()
  expect(rateLimitNotice(403, headers, 'You have exceeded a secondary rate limit', now))
    .toEqual({ kind: 'secondary', until: now + 60_000 })
  headers.set('retry-after', '20')
  expect(rateLimitNotice(429, headers, 'Too many requests', now)).toEqual({ kind: 'secondary', until: now + 20_000 })
  headers.set('x-ratelimit-remaining', '0')
  expect(rateLimitNotice(403, headers, 'API rate limit exceeded', now)).toEqual({ kind: 'primary', until: reset * 1000 })
  expect(rateLimitNotice(429, new Headers(), 'Too many requests', now)).toEqual({ kind: 'unknown', until: now + 60_000 })
})
