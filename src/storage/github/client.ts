import { StorageError } from '../errors'

export const GITHUB_API = 'https://api.github.com'

export interface GitHubClientOptions {
  token: string
  fetchFn?: typeof fetch
}

/** Thin authenticated wrapper around the GitHub REST API with error mapping. */
export class GitHubClient {
  private readonly token: string
  private readonly fetchFn: typeof fetch
  private readonly conditionalCache = new Map<string, { etag: string; data: unknown }>()
  private readonly reads = new Map<string, Promise<unknown>>()
  private limitedUntil?: Date
  /**
   * OAuth scopes of the token from the last response (`X-OAuth-Scopes`, which GitHub exposes
   * via CORS). Classic tokens list their scopes; null when the header was absent.
   */
  scopes: string[] | null = null

  constructor(opts: GitHubClientOptions) {
    this.token = opts.token
    this.fetchFn = opts.fetchFn ?? ((...args) => fetch(...args))
  }

  async request<T>(method: string, path: string, body?: unknown, conditional = false): Promise<T> {
    if (this.limitedUntil && this.limitedUntil.getTime() > Date.now()) {
      throw new StorageError('rateLimit', undefined, { resetAt: this.limitedUntil })
    }
    const cached = conditional ? this.conditionalCache.get(path) : undefined
    let res: Response
    try {
      res = await this.fetchFn(`${GITHUB_API}${path}`, {
        method,
        // GitHub sends max-age=60 on GETs; we always need the latest state.
        cache: 'no-store',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${this.token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(cached ? { 'If-None-Match': cached.etag } : {}),
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      })
    } catch (e) {
      // Guarded: Node has no `navigator.onLine` (and before v21 no `navigator`).
      // eslint-disable-next-line no-restricted-globals
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false
      throw new StorageError(offline ? 'offline' : 'network', String(e))
    }
    if (res.status === 304 && cached) return cached.data as T
    const scopes = res.headers.get('x-oauth-scopes')
    this.scopes = scopes === null ? null : scopes.split(',').map((s) => s.trim()).filter(Boolean)
    if (res.ok) {
      const data = (res.status === 204 ? undefined : await res.json()) as T
      if (conditional) {
        const etag = res.headers.get('etag')
        if (etag) this.conditionalCache.set(path, { etag, data })
        else this.conditionalCache.delete(path)
      }
      return data
    }
    const error = await toStorageError(res)
    if (error.kind === 'rateLimit') this.limitedUntil = error.resetAt ?? new Date(Date.now() + 60_000)
    throw error
  }

  get<T>(path: string) {
    return this.read<T>(path, false)
  }

  getConditional<T>(path: string) {
    return this.read<T>(path, true)
  }

  private async read<T>(path: string, conditional: boolean): Promise<T> {
    const key = `${conditional}:${path}`
    const current = this.reads.get(key)
    if (current) return current as Promise<T>
    const pending = this.request<T>('GET', path, undefined, conditional)
    this.reads.set(key, pending)
    try {
      return await pending
    } finally {
      this.reads.delete(key)
    }
  }
}

async function toStorageError(res: Response): Promise<StorageError> {
  let message = `${res.status}`
  try {
    const data = (await res.json()) as { message?: string }
    if (data.message) message = data.message
  } catch {
    // body is not JSON
  }
  const status = res.status
  const remaining = res.headers.get('x-ratelimit-remaining')
  const retryAfter = res.headers.get('retry-after')
  if (status === 429 || (status === 403 && (remaining === '0' || retryAfter || /rate limit/i.test(message)))) {
    const now = Date.now()
    const retryMs = retryAfter && /^\d+$/.test(retryAfter)
      ? now + Number(retryAfter) * 1000
      : Date.parse(retryAfter ?? '')
    const resetMs = Number(res.headers.get('x-ratelimit-reset')) * 1000
    const next = [retryMs, ...(remaining === '0' || !retryAfter ? [resetMs] : [])]
      .filter((time) => Number.isFinite(time) && time > now && time <= 8.64e15)
    const resetAt = next.length ? new Date(Math.max(...next)) : undefined
    return new StorageError('rateLimit', message, { resetAt, status })
  }
  switch (status) {
    case 401:
      return new StorageError('auth', message, { status })
    case 403:
      return new StorageError('forbidden', message, { status })
    case 404:
      return new StorageError('notFound', message, { status })
    case 409:
    case 422:
      return new StorageError('conflict', message, { status })
    default:
      return new StorageError('unknown', message, { status })
  }
}
