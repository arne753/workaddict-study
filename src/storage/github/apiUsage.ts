export interface GitHubQuota {
  limit: number
  remaining: number
  used: number
  resetAt: number
  observedAt: number
}

export interface GitHubThrottle {
  kind: 'primary' | 'secondary' | 'unknown'
  until: number
}

export interface GitHubApiUsage {
  getSnapshot(): { quota?: GitHubQuota; throttle?: GitHubThrottle }
  subscribe(listener: () => void): () => void
}

function whole(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value)) return undefined
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : undefined
}

function resetTime(headers: Headers): number | undefined {
  const value = (whole(headers.get('x-ratelimit-reset')) ?? 0) * 1000
  return value > 0 && value <= 8.64e15 ? value : undefined
}

export function rateLimitNotice(status: number, headers: Headers, message: string, now = Date.now()): GitHubThrottle | undefined {
  if (status !== 403 && status !== 429) return undefined
  const remaining = whole(headers.get('x-ratelimit-remaining'))
  const retryAfter = headers.get('retry-after')
  const secondary = /secondary rate limit|abuse detection/i.test(message)
  if (status !== 429 && remaining !== 0 && retryAfter === null && !secondary && !/rate limit/i.test(message)) return undefined
  const kind = remaining === 0 ? 'primary' : secondary || remaining !== undefined ? 'secondary' : 'unknown'
  const seconds = whole(retryAfter)
  const retryAt = seconds === undefined ? Date.parse(retryAfter ?? '') : now + seconds * 1000
  const waits = [retryAt, kind === 'secondary' ? 0 : resetTime(headers) ?? 0]
    .filter((time) => time > now && time <= 8.64e15)
  return { kind, until: waits.length ? Math.max(...waits) : now + 60_000 }
}

export class GitHubApiUsageTracker implements GitHubApiUsage {
  private httpRequests = 0
  private snapshot: ReturnType<GitHubApiUsage['getSnapshot']> = {}
  private readonly listeners = new Set<() => void>()

  getSnapshot = () => this.snapshot
  requestCount = () => this.httpRequests
  noteRequest() { this.httpRequests += 1 }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private update(change: Partial<typeof this.snapshot>) {
    this.snapshot = { ...this.snapshot, ...change }
    this.listeners.forEach((listen) => listen())
  }

  observe(headers: Headers, now = Date.now()) {
    const resource = headers.get('x-ratelimit-resource')
    if (resource !== null && resource !== 'core') return
    const limit = whole(headers.get('x-ratelimit-limit'))
    const remaining = whole(headers.get('x-ratelimit-remaining'))
    const resetAt = resetTime(headers)
    if (!limit || remaining === undefined || remaining > limit || resetAt === undefined) return
    const used = whole(headers.get('x-ratelimit-used')) ?? limit - remaining
    const previous = this.snapshot.quota
    if (previous && (resetAt < previous.resetAt ||
      (resetAt === previous.resetAt && remaining > previous.remaining))) return
    this.update({ quota: { limit, remaining, used, resetAt, observedAt: now } })
  }

  limit(throttle: GitHubThrottle) {
    if ((this.snapshot.throttle?.until ?? 0) <= throttle.until) this.update({ throttle })
  }
}
