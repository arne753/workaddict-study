import { configuredWorkspaces, type Workspace } from '../../messaging/src/github'
import { GitHubClient } from '../../src/storage/github/client'
import { GitHubIdentity } from '../../src/storage/github/githubAdapter'
import { GitHubFileStore } from '../../src/storage/github/githubStore'
import { createBlobCache } from '../../src/storage/github/blobCache'
import { RepoAdapter } from '../../src/storage/repoAdapter'
import { isStorageError, StorageError } from '../../src/storage/errors'
import { isLogin, isIsoTimestamp } from '../../src/storage/validate'
import type { StopRequest } from '../../src/features/tracker/stopRequest'

const origin = 'https://arne753.github.io'
const service = 'https://workaddict-study-timer.arne753.workers.dev'
const encoder = new TextEncoder()
const lifetime = 6 * 3600_000
type Job = { workspace: Workspace; actor: string; token: string; stop: StopRequest }
type Operation = Job & { version: string }
type RecordState =
  | { status: 'accepted'; iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer; attempt: number; expires: number }
  | { status: 'saved' | 'changed' | 'failed'; expires: number }

interface Transaction {
  put(key: string, value: RecordState): Promise<void>
  setAlarm(time: number): Promise<void>
}
export interface Storage {
  get(key: string): Promise<RecordState | undefined>
  transaction(fn: (tx: Transaction) => Promise<void>): Promise<void>
  deleteAll(): Promise<void>
  setAlarm(time: number): Promise<void>
}
export interface Env {
  WORKSPACES: string
  STOP_KEY: string
  DRAIN_ONLY?: string
  INGRESS: { limit(input: { key: string }): Promise<{ success: boolean }> }
  STOPS: { idFromName(name: string): unknown; get(id: unknown): { fetch(req: Request): Promise<Response> } }
}

function workspaceFor(env: Env, repo: string, branch: string) {
  return configuredWorkspaces(env.WORKSPACES).find(w => w.repo === repo && w.branch === branch)
}

function validate(body: Job, env: Env, token: string): Job | null {
  const { workspace, actor, stop } = body
  const allowed = workspaceFor(env, workspace.repo, workspace.branch)
  if (!allowed || !isLogin(actor) || !stop) return null
  const { id, timerId, start, end, description, edits, targetLogin } = stop
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) ||
      typeof timerId !== 'string' || !timerId || timerId === 'pending' || timerId.length > 128 ||
      !isIsoTimestamp(start) || !isIsoTimestamp(end) || Date.parse(end) > Date.now() + 30_000 ||
      (targetLogin !== undefined && (!isLogin(targetLogin) || targetLogin === actor || description !== undefined || edits !== undefined)) ||
      (description !== undefined && typeof description !== 'string') ||
      (edits !== undefined && (!edits || !isIsoTimestamp(edits.start) || Date.parse(edits.start) >= Date.parse(end) ||
        (edits.projectId !== null && typeof edits.projectId !== 'string')))) return null
  return { workspace: allowed, actor, token, stop: {
    id, timerId, start, end, targetLogin, description,
    edits: edits && { start: edits.start, projectId: edits.projectId },
  } }
}

const reply = (status: number, state?: string) => new Response(state ?? null, { status, headers: {
  'Access-Control-Allow-Origin': origin, 'Cache-Control': 'no-store',
  'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '3600',
} })

export default {
  async fetch(req: Request, env: Env) {
    if (req.url !== service + '/stop' || req.headers.get('Origin') !== origin) return reply(403)
    if (req.method === 'OPTIONS') return reply(204)
    const token = req.headers.get('Authorization')?.match(/^Bearer (ghu_[a-zA-Z0-9_]{10,512})$/)?.[1]
    if (req.method !== 'POST' || !token || req.headers.get('Content-Type') !== 'application/json' ||
        Number(req.headers.get('Content-Length') ?? Infinity) > 32768) return reply(400)
    try {
      if (!(await env.INGRESS.limit({ key: req.headers.get('CF-Connecting-IP') ?? 'unknown' })).success) return reply(429)
      const body = await req.json() as Job
      if (!workspaceFor(env, body.workspace.repo, body.workspace.branch)) return reply(412)
      const job = validate(body, env, token)
      if (!job) return reply(400)
      // Only a byte-equivalent, authenticated retry can retrieve this opaque receipt.
      const payload = JSON.stringify(job)
      const hash = await crypto.subtle.digest('SHA-256', encoder.encode(payload))
      const id = env.STOPS.idFromName(btoa(String.fromCharCode(...new Uint8Array(hash))))
      return await env.STOPS.get(id).fetch(new Request('https://internal/stop', { method: 'POST', body: payload }))
    } catch { return reply(503) }
  },
}

async function authorized({ workspace, actor, token, stop }: Job) {
  const [owner, repo] = workspace.repo.split('/') as [string, string]
  const client = new GitHubClient({ token, fetchFn: (url, opts) => fetch(url, {
    ...opts, redirect: 'manual', headers: { ...opts?.headers, 'User-Agent': 'workaddict-study-timer' },
  }) })
  const identity = new GitHubIdentity(client, owner, repo)
  const [user] = await Promise.all([identity.getCurrentUser(), identity.verifyWorkspace()])
  const info = identity.peekMetadata()?.repo
  if (user.login !== actor || info?.id !== workspace.id || info.full_name.toLowerCase() !== workspace.repo ||
      info.permissions?.push !== true) throw new StorageError('forbidden')
  const store = new GitHubFileStore({ client, owner, repo, branch: workspace.branch,
    requireExistingBranch: true, cache: createBlobCache({ persist: false }) })
  const target = { login: stop.targetLogin ?? user.login, timerId: stop.timerId }
  return { adapter: new RepoAdapter(store, identity), target }
}

function permanent(error: unknown) {
  return isStorageError(error) && ['auth', 'forbidden', 'publicRepo', 'forbiddenRole', 'projectNotAssigned',
    'readOnly', 'schemaTooNew', 'corruptData'].includes(error.kind)
}

export class TimerStop {
  private readonly storage: Storage
  private admitting?: Promise<Response>
  constructor(ctx: { storage: Storage }, private readonly env: Env) { this.storage = ctx.storage }

  private key() {
    const secret = this.env.STOP_KEY
    if (!/^[0-9a-f]{64}$/.test(secret)) throw new Error('Invalid binding')
    const bytes = Uint8Array.from(secret.match(/../g)!, pair => parseInt(pair, 16))
    return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
  }

  private save(state: RecordState, at = state.expires) {
    return this.storage.transaction(async tx => {
      await tx.put('operation', state)
      await tx.setAlarm(at)
    })
  }

  async fetch(req: Request) {
    if (this.admitting) return (await this.admitting).clone()
    this.admitting = this.admit(req)
    try { return await this.admitting } finally { this.admitting = undefined }
  }

  private async admit(req: Request) {
    try {
      const current = await this.storage.get('operation')
      if (current) return reply(current.status === 'accepted' ? 202 : 200, current.status)
      // During an approved cutover, allow authenticated receipt retries
      // and existing alarms, but never accept a new background Git writer.
      // A retryable response keeps the original stop journal on its device.
      if (this.env.DRAIN_ONLY === '1') return reply(503)
      const job = await req.json() as Job
      const { adapter, target } = await authorized(job)
      const version = await adapter.observeTimerStop(target)
      if (!version) return reply(409)
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await this.key(),
        encoder.encode(JSON.stringify({ ...job, version })))
      await this.save({ status: 'accepted', ciphertext, iv, attempt: 0, expires: Date.now() + lifetime }, Date.now())
      return reply(202, 'accepted')
    } catch (error) {
      return reply(isStorageError(error, 'auth') ? 401 : permanent(error) ? 403 : 503)
    }
  }

  async alarm() {
    const state = await this.storage.get('operation')
    if (!state) return
    if (state.status !== 'accepted') {
      if (Date.now() >= state.expires) await this.storage.deleteAll()
      else await this.storage.setAlarm(state.expires)
      return
    }
    const finish = (status: 'saved' | 'changed' | 'failed') => this.save({ status, expires: Date.now() + 86400_000 })
    if (Date.now() >= state.expires) return finish('failed')
    // A runtime interruption (including after a successful PATCH) must leave another wakeup.
    await this.storage.setAlarm(Math.min(state.expires, Date.now() + 120_000))
    try {
      const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: state.iv }, await this.key(), state.ciphertext)
      const job: Operation = JSON.parse(new TextDecoder().decode(data))
      const { workspace, stop } = job
      if (workspaceFor(this.env, workspace.repo, workspace.branch)?.id !== workspace.id) return finish('failed')
      const { adapter, target } = await authorized(job)
      const entry = await adapter.stopTimer(new Date(stop.end), target, stop.description, {
        edits: stop.edits, originalStart: stop.targetLogin ? undefined : stop.start,
        ownerLookupStart: stop.targetLogin ? stop.start : undefined, observedVersion: job.version,
      })
      return finish(entry ? 'saved' : 'changed')
    } catch (error) {
      if (permanent(error)) return finish('failed')
      const reset = isStorageError(error) ? error.resetAt?.getTime() ?? 0 : 0
      const delay = Math.min(900_000, 2000 * 2 ** state.attempt) + Math.random() * 1000
      await this.save({ ...state, attempt: state.attempt + 1 }, Math.min(state.expires, Math.max(reset, Date.now() + delay)))
    }
  }
}
