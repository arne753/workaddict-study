import { StorageError } from '../errors'
import { GitHubApiUsageTracker, rateLimitNotice } from './apiUsage'

export const GITHUB_API = 'https://api.github.com'
export const GITHUB_READ_TIMEOUT_MS = 30_000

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
  readonly usage = new GitHubApiUsageTracker()
  /**
   * OAuth scopes of the token from the last response (`X-OAuth-Scopes`, which GitHub exposes
   * via CORS). Classic tokens list their scopes; null when the header was absent.
   */
  scopes: string[] | null = null

  constructor(opts: GitHubClientOptions) {
    this.token = opts.token
    this.fetchFn = opts.fetchFn ?? ((...args) => fetch(...args))
  }

  async request<T>(
    method: string, path: string, body?: unknown, conditional = false,
    timeoutMs = method === 'GET' ? GITHUB_READ_TIMEOUT_MS : undefined,
  ): Promise<T> {
    if (timeoutMs === undefined) return this.sendRequest<T>(method, path, body, conditional)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    try {
      return await this.sendRequest<T>(method, path, body, conditional, controller.signal)
    } catch (error) {
      if (controller.signal.aborted) throw new StorageError('timeout')
      throw error
    } finally {
      clearTimeout(timeout)
    }
  }

  private async sendRequest<T>(method: string, path: string, body: unknown, conditional: boolean, signal?: AbortSignal): Promise<T> {
    const throttle = this.usage.getSnapshot().throttle
    if (throttle && throttle.until > Date.now()) {
      throw new StorageError('rateLimit', undefined, { resetAt: new Date(throttle.until) })
    }
    const cached = conditional ? this.conditionalCache.get(path) : undefined
    let res: Response
    try {
      this.usage.noteRequest()
      res = await this.fetchFn(`${GITHUB_API}${path}`, {
        method,
        signal,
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
    this.usage.observe(res.headers)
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
    throw await toStorageError(res, this.usage)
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

async function toStorageError(res: Response, usage: GitHubApiUsageTracker): Promise<StorageError> {
  let message = `${res.status}`
  try {
    const data = (await res.json()) as { message?: string }
    if (data.message) message = data.message
  } catch {
    // body is not JSON
  }
  const status = res.status
  const throttle = rateLimitNotice(status, res.headers, message)
  if (throttle) {
    usage.limit(throttle)
    return new StorageError('rateLimit', message, { resetAt: new Date(throttle.until), status })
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
