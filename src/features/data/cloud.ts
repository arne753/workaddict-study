import type { QueryClient } from '@tanstack/react-query'
import type { BlobCache } from '../../storage/github/blobCache'
import type { Exam, ExamSummary } from '../../domain/exams'
import type { TimeEntry } from '../../domain/types'
import { monthKey } from '../../domain/month'
import type { Session } from '../auth/session'
import { StorageError } from '../../storage/errors'
import { PATHS, RepoAdapter } from '../../storage/repoAdapter'
import type {
  Collaborator,
  FileStore,
  StorageAdapter,
  WrappedTrophySnapshot,
} from '../../storage/types'

const examLab = import.meta.env.MODE === 'study-d1-exams'
export const labMode = import.meta.env.MODE === 'study-d1' || examLab
export const cloudOrigin = labMode
  ? examLab
    ? 'https://workaddict-study-exams.arne753.workers.dev'
    : 'https://workaddict-study-d1-lab.arne753.workers.dev'
  : import.meta.env.MODE === 'production' &&
      /^[a-f0-9]{64}$/.test(import.meta.env.VITE_STUDY_D1 ?? '')
    ? 'https://workaddict-study-data.arne753.workers.dev'
    : null

type Login = Extract<Session, { mode: 'github' }>
export function labSession(): Login {
  const selected = new URLSearchParams(location.search).get('as') ?? 'you'
  const actor = ['you', 'sam', 'kim', 'alex'].includes(selected) ? selected : 'you'
  return { mode: 'github', token: 'fixture-' + actor, branch: 'main', repo: 'synthetic/study' }
}

type Lease = { login: string; repo: string; branch: string; id: number; ttl: number; lease: string }
async function request<T>(
  path: string,
  token: string,
  body: unknown,
  keepalive = false,
): Promise<T> {
  if (
    path === 'session' &&
    (labMode
      ? !/^fixture-(you|sam|alex|kim)$/.test(token)
      : !/^ghu_[a-zA-Z0-9_]{20,250}$/.test(token))
  )
    throw new StorageError('auth')
  const payload = JSON.stringify(body)
  try {
    const response = await fetch(cloudOrigin + '/api/' + path, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: payload,
      keepalive: keepalive && new TextEncoder().encode(payload).length <= 60000,
      signal: AbortSignal.timeout(30000),
    })
    if (response.status === 429) throw new StorageError('rateLimit')
    if (!response.ok) {
      const error = (await response.json()).error
      throw new StorageError(response.status === 401 ? 'auth' : (error ?? 'network'))
    }
    return (await response.json()) as T
  } catch (e) {
    if (e instanceof StorageError) throw e
    throw new StorageError('network')
  }
}
// The OAuth callback, profile check and adapter startup share a single
// short-lived handoff. Drop it on first use and never persist the lease.
let handoff: { token: string; lease: Lease; until: number } | undefined
function recent(token: string) {
  return handoff?.token === token && handoff.until > Date.now() ? handoff.lease : undefined
}
export async function cloudLogin(token: string) {
  let lease = recent(token)
  if (!lease) {
    lease = await request<Lease>('session', token, {})
    const current = { token, lease, until: Date.now() + 30000 }
    handoff = current
    if (typeof window !== 'undefined')
      window.setTimeout(() => {
        if (handoff === current) handoff = undefined
      }, 30000)
  }
  return {
    ok: true as const,
    user: { login: lease.login },
    repo: {
      full_name: lease.repo,
      default_branch: lease.branch,
      owner: { login: lease.repo.split('/')[0]!, type: 'User' },
      private: true,
    },
    scopes: undefined,
    ownerType: undefined,
  }
}
type Scope = { files: Map<string, string>; data: Map<string, unknown> }
type Sync = {
  revision: number
  files: [string, string | null, unknown][]
  people?: Collaborator[]
  exams?: ExamSummary
  recovery?: string[]
}
const sessions = new WeakMap<object, Projection>()
const adapters = new WeakMap<StorageAdapter, Projection>()
export async function messagingLease(session: object) {
  const state = sessions.get(session)
  if (!state) throw new StorageError('auth')
  return (await state.auth()).lease
}
export function cloudConnected(session: object) {
  return sessions.get(session)?.isConnected() ?? false
}
export function watchCloud(adapter: StorageAdapter, client: QueryClient) {
  return adapters.get(adapter)?.watch(client)
}
export function logoutCloud(adapter: StorageAdapter) {
  adapters.get(adapter)?.logout()
}

// Read-through view only. There is deliberately no public file write endpoint.
class Projection implements FileStore {
  revision = 0
  historyEpoch = 0
  recovery = new Set<string>()
  scope: Scope = { files: new Map(), data: new Map() }
  snapshots = new WeakMap<Map<string, string>, Scope>()
  members: Collaborator[] = []
  exams?: ExamSummary
  private onExamSync?: (value: ExamSummary) => void
  identity?: Lease
  private renewal?: Promise<Lease>
  private connected = false
  private pushedUntil = 0
  isConnected() {
    return this.connected
  }
  private expires = 0
  private validUntil = 0
  private rosterUntil = 0
  private refresh?: Promise<Map<string, string>>
  private generation = 0
  private queue = new Map<Scope, Map<string, (value: TimeEntry[] | Promise<never>) => void>>()
  constructor(
    private session: Login,
    private cache?: BlobCache,
  ) {
    sessions.set(session, this)
  }
  async auth() {
    if (!labMode && !this.identity) {
      const scope = JSON.stringify([this.session.repo.toLowerCase(), this.session.branch])
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope))
      const hex = [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, '0')).join('')
      if (hex !== import.meta.env.VITE_STUDY_D1 || !this.session.token.startsWith('ghu_'))
        throw new StorageError('forbidden')
    }
    if (this.identity && this.expires > Date.now() + 60000) return Promise.resolve(this.identity)
    if (!this.renewal) {
      const initial = !this.identity && recent(this.session.token)
      if (initial) handoff = undefined
      this.renewal = (
        initial ? Promise.resolve(initial) : request<Lease>('session', this.session.token, {})
      )
        .then((info) => {
          if (
            info.repo.toLowerCase() !== this.session.repo.toLowerCase() ||
            info.branch !== this.session.branch ||
            (this.identity && (info.login !== this.identity.login || info.id !== this.identity.id))
          )
            throw new StorageError('forbidden')
          this.expires = Date.now() + info.ttl - (initial ? 30000 : 0)
          this.identity = info
          return info
        })
        .finally(() => {
          this.renewal = undefined
        })
    }
    return this.renewal
  }
  logout() {
    const token = this.identity?.lease
    if (token) void request('logout', token, {}, true).catch(() => {})
    sessions.delete(this.session)
  }
  async call<T>(path: string, body: object, keepalive = false): Promise<T> {
    const args = { ...body, version: 1 }
    const lease = await this.auth()
    try {
      return await request(path, lease.lease, args, keepalive)
    } catch (e) {
      if (!(e instanceof StorageError) || e.kind !== 'auth') throw e
      if (this.identity === lease) this.expires = 0
      return request(path, (await this.auth()).lease, args, keepalive)
    }
  }
  async actor() {
    await this.listFiles()
    const person = this.members.find((p) => p.login === this.identity?.login)
    if (!person) throw new StorageError('forbidden')
    return person
  }
  invalidate() {
    this.pushedUntil = 0
    this.validUntil = 0
    this.generation++
  }
  async listFiles(fresh = false): Promise<Map<string, string>> {
    if ((!fresh && this.validUntil > Date.now()) || this.pushedUntil > Date.now())
      return this.scope.files
    if (!this.refresh) {
      const current = this.generation
      this.refresh = this.call<Sync>('sync', {
        since: this.revision,
        exams: true,
        roster: this.rosterUntil < Date.now(),
      })
        .then((update) => {
          // Only a timer/history delta can overtake this sync. Keep the day
          // change even when its file versions have already been superseded.
          this.exams = update.exams
          if (update.exams) this.onExamSync?.(update.exams)
          if (update.revision < this.revision) return this.scope.files
          const { files, data } = this.scope
          if (update.recovery) this.recovery = new Set(update.recovery)
          if (update.people) {
            this.members = update.people
            this.rosterUntil = Date.now() + 300000
          }
          if (update.files.length) {
            const scope = { files: new Map(files), data: new Map(data) }
            for (const [path, version, value] of update.files) {
              if (path.startsWith('entries/')) this.historyEpoch++
              scope.data.delete(path)
              if (version === null) scope.files.delete(path)
              else {
                scope.files.set(path, version)
                if (!path.startsWith('entries/')) scope.data.set(path, value)
              }
            }
            this.scope = scope
            this.snapshots.set(scope.files, scope)
          }
          this.revision = update.revision
          this.validUntil =
            current === this.generation ? Date.now() + (this.connected ? 15000 : 1500) : 0
          return this.scope.files
        })
        .finally(() => {
          this.refresh = undefined
        })
    }
    const files = await this.refresh
    return this.validUntil ? files : this.listFiles()
  }
  async read<T>(path: string, files?: Map<string, string>): Promise<T | null> {
    const scope = this.snapshots.get(files ?? (await this.listFiles()))
    if (!scope || !scope.files.has(path)) return null
    if (!scope.data.has(path) && path.startsWith('entries/')) {
      const promise = new Promise<TimeEntry[]>((resolve) => {
        if (!this.queue.has(scope)) {
          this.queue.set(scope, new Map())
          queueMicrotask(() => void this.load(scope))
        }
        this.queue.get(scope)!.set(path, resolve)
      })
      scope.data.set(path, promise)
    }
    const item = scope.data.get(path)
    try {
      const resolved = await item
      if (item instanceof Promise)
        for (const view of [scope, this.scope]) {
          if (view.data.get(path) === item) view.data.set(path, resolved)
        }
      return (resolved ?? null) as T | null
    } catch (error) {
      for (const view of [scope, this.scope])
        if (view.data.get(path) === item) view.data.delete(path)
      throw error
    }
  }
  private async load(scope: Scope) {
    const waiting = this.queue.get(scope)!
    this.queue.delete(scope)
    const keys: string[][] = []
    const parts = new Map([...waiting.keys()].map((path) => [path, [] as TimeEntry[]]))
    try {
      await Promise.all(
        [...waiting.keys()].map(async (path) => {
          const version = scope.files.get(path)!
          const cached = await this.cache?.get(version, true)
          if (cached !== undefined) parts.set(path, JSON.parse(cached))
          else keys.push([path, version])
        }),
      )
      // Keep requests bounded even when a decade of history is missing.
      for (let offset = 0; offset < keys.length; offset += 40) {
        const group = keys.slice(offset, offset + 40)
        let cursor: unknown
        let throttled = false
        do {
          try {
            const page = await this.call<{ entries: TimeEntry[]; next: unknown }>('history', {
              keys: group,
              cursor,
            })
            for (const entry of page.entries)
              parts.get(PATHS.entries(entry.login, monthKey(entry.start)))!.push(entry)
            cursor = page.next
          } catch (error) {
            if (throttled || !(error instanceof StorageError) || error.kind !== 'rateLimit')
              throw error
            throttled = true
            await new Promise((resolve) => setTimeout(resolve, 61000))
            cursor ??= ['', -1]
          }
        } while (cursor)
        // Keep completed batches for a retry if a later group conflicts.
        for (const [path] of group) {
          waiting.get(path!)!(parts.get(path!)!)
          waiting.delete(path!)
        }
      }
      if (this.cache)
        for (const [path, version] of keys) {
          const canonical = parts
            .get(path!)!
            .map((e) =>
              Object.fromEntries(
                Object.entries(e).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
              ),
            )
          void this.cache.set(version!, JSON.stringify(canonical), true)
        }
      for (const [path, resolve] of waiting) resolve(parts.get(path)!)
    } catch (error) {
      this.invalidate()
      for (const resolve of waiting.values()) resolve(Promise.reject(error))
    }
  }
  async write<T>(): Promise<T> {
    throw new StorageError('forbidden')
  }
  async writeMany(): Promise<void> {
    throw new StorageError('forbidden')
  }
  async command<T>(cmd: unknown[], operation: string = crypto.randomUUID()): Promise<T> {
    const response = await this.call<{ result: T; revision: number; stale?: boolean }>(
      'command',
      { cmd, operation },
      cmd[0] === 'stopTimer',
    )
    if (response.revision > this.revision) this.invalidate()
    if (response.stale) {
      await this.listFiles(true)
      throw new StorageError('conflict')
    }
    return response.result
  }
  private push(packet: Sync & { event: string }) {
    if (!this.revision || packet.revision !== this.revision + 1 || !packet.files.length)
      return false
    const scope = { files: new Map(this.scope.files), data: new Map(this.scope.data) }
    for (const [path, version, value] of packet.files) {
      const previous = scope.files.get(path) ?? null
      if (path.startsWith('entries/')) {
        const { base, first, remove, add } = value as {
          base: string | null
          first: number
          remove: number
          add: TimeEntry[]
        }
        if (previous !== base) return false
        const rows = previous === null ? [] : scope.data.get(path)
        if (Array.isArray(rows)) {
          if (first < 0 || remove < 0 || first + remove > rows.length) return false
          scope.data.set(path, [...rows.slice(0, first), ...add, ...rows.slice(first + remove)])
        } else scope.data.delete(path) // uncached month, fetch only on demand
      } else if (path.startsWith('timers/')) scope.data.set(path, value)
      else return false
      if (version === null) {
        scope.files.delete(path)
        scope.data.delete(path)
      } else scope.files.set(path, version)
    }
    if (packet.event === 'history') this.historyEpoch++
    this.scope = scope
    this.snapshots.set(scope.files, scope)
    this.revision = packet.revision
    this.validUntil = Date.now() + 15000
    this.pushedUntil = Date.now() + 1000
    return true
  }
  watch(client: QueryClient) {
    // Reconcile missed notifications during ordinary syncs as well as reconnects.
    this.onExamSync = (summary) => {
      client.setQueriesData(
        { queryKey: ['next-exams', summary.today], fetchStatus: 'idle' },
        summary,
      )
    }
    let ws: WebSocket | undefined,
      disposed = false,
      delay = 1000
    let retry: ReturnType<typeof setTimeout>, renew: ReturnType<typeof setTimeout>
    const update = (event: string) => {
      if (disposed) return
      let delivered = false
      if (event.startsWith('{')) {
        try {
          const packet = JSON.parse(event)
          if (packet.revision === this.revision) {
            event = packet.event
            delivered = true
          } else {
            delivered = this.push(packet)
            event = delivered ? packet.event : 'settings'
          }
        } catch {
          event = 'settings'
        }
      }
      if (event === 'messages') {
        window.dispatchEvent(new Event('study-message'))
        return
      }
      if (!delivered) {
        // A gap or a large event can overtake the initial paged fetch.
        // Mark that read obsolete even if React Query coalesces the refresh.
        if (event === 'history' || event === 'settings') this.historyEpoch++
        this.invalidate()
      }
      const keys =
        event === 'exams'
          ? ['next-exams', 'my-exams']
          : event === 'timers'
            ? ['timers']
            : event === 'history'
              ? ['timers', 'entries']
              : [
                  'workspace',
                  'members',
                  'roles',
                  'access',
                  'entries',
                  'personal-preferences',
                  'feature-suggestions',
                  'next-exams',
                  'my-exams',
                  'timers',
                ]
      if (event === 'settings') this.rosterUntil = 0
      for (const key of keys) void client.invalidateQueries({ queryKey: [key] })
    }
    const reconnect = () => {
      if (disposed) return
      clearTimeout(renew)
      retry = setTimeout(connect, delay)
      delay = Math.min(60000, delay * 2)
    }
    const connect = async () => {
      try {
        const { lease } = await this.auth()
        if (disposed) return
        ws = new WebSocket(cloudOrigin!.replace('https:', 'wss:') + '/api/events', [
          'study-v2',
          lease,
        ])
        ws.onopen = () => {
          this.connected = true
          delay = 1000
          update('settings')
          update('messages')
        }
        ws.onmessage = (e) => update(e.data)
        ws.onclose = () => {
          this.connected = false
          this.invalidate()
          reconnect()
        }
        renew = setTimeout(() => ws?.close(), Math.max(1000, this.expires - Date.now() - 45000))
      } catch {
        reconnect()
      }
    }
    void connect()
    // Some networks block upgrades. Reconcile independently of the already
    // scheduled long poll until the socket succeeds.
    const fallback = setInterval(() => {
      if (!this.connected && document.visibilityState === 'visible') {
        update('settings')
        update('messages')
      }
    }, 60000)
    return () => {
      disposed = true
      this.onExamSync = undefined
      clearInterval(fallback)
      clearTimeout(retry)
      clearTimeout(renew)
      ws?.close()
    }
  }
}

export function cloudAdapter(session: Login, cache?: BlobCache): StorageAdapter {
  const store = new Projection(session, cache)
  const adapter = new RepoAdapter(
    store,
    {
      getCurrentUser: () => store.actor(),
      listCollaborators: async () => {
        await store.listFiles()
        return store.members
      },
      isAdmin: async () => (await store.actor()).admin,
    },
    { wrappedWorkspaceId: () => JSON.stringify([store.identity!.id, session.branch]) },
  )
  adapters.set(adapter, store)
  const localTrophies = adapter.getWrappedTrophies.bind(adapter)
  const confirmed = new Map<string, string>()
  const history = adapter.listStudyHistory.bind(adapter)
  const list = adapter.listEntries.bind(adapter)
  const all = adapter.listAllEntries.bind(adapter)
  async function consistent<T>(read: () => Promise<T>, fresh = false) {
    for (let attempt = 0; ; attempt++) {
      await store.listFiles(fresh || attempt > 0)
      const epoch = store.historyEpoch
      try {
        const result = await read()
        if (epoch === store.historyEpoch) return result
        throw new StorageError('conflict')
      } catch (error) {
        if (attempt >= 3 || !(error instanceof StorageError) || error.kind !== 'conflict')
          throw error
        store.invalidate()
      }
    }
  }
  const overrides: Partial<StorageAdapter> = {
    exams: {
      async next(today) {
        // A day change needs a fresh projection even without a new revision.
        // Never send the requested day to the server.
        if (store.exams && store.exams.today !== today) store.invalidate()
        await store.listFiles()
        return store.exams ?? null
      },
      list: () => store.call<Exam[]>('exams', {}),
      change: (change, operation) => store.command(['changeExam', change], operation),
    },
    listStudyHistory: (fresh) => consistent(() => history(false), fresh),
    listEntries: (range) => consistent(() => list(range)),
    listAllEntries: () => consistent(all),
    async updateWorkspace(fn) {
      const current = await adapter.getWorkspace()
      return store.command(['updateWorkspace', fn(current), store.scope.files.get(PATHS.workspace)])
    },
    async getWrappedTrophies(confirm, onVerified, week) {
      const revision = store.revision
      const local = await localTrophies(false, undefined, week)
      if (!local || !confirm || !store.recovery.has(local.weekId)) return local
      const key = [
        local.weekId,
        store.scope.files.get(PATHS.workspace),
        local.rosterRevision,
        store.scope.files.get(PATHS.wrappedAwards),
      ].join(':')
      if (key === confirmed.get(local.weekId)) return local
      if (store.revision !== revision) return null
      let result: WrappedTrophySnapshot | null
      try {
        result = await store.command<WrappedTrophySnapshot | null>([
          'getWrappedTrophies',
          local.weekId,
          revision,
        ])
      } catch (error) {
        if (error instanceof StorageError && error.kind === 'conflict') return null
        throw error
      }
      if (store.revision !== revision) return null
      if (!result) {
        confirmed.set(local.weekId, key)
        return local
      }
      if (!result.confirmationPending) confirmed.set(local.weekId, key)
      const snapshot = {
        ...result,
        historyRevision: local.historyRevision,
        rosterRevision: local.rosterRevision,
      }
      onVerified?.(snapshot)
      return snapshot
    },
    getWrappedAnalytics: () => store.command(['getWrappedAnalytics']),
    setRole: (...args) => store.command(['setRole', ...args]),
    saveEntry: (...args) => store.command(['saveEntry', ...args]),
    saveEntries: (...args) => store.command(['saveEntries', ...args]),
    deleteEntry: (...args) => store.command(['deleteEntry', ...args]),
    startTimer: (fields, now = new Date(), observed) =>
      store.command(['startTimer', fields, now, observed]),
    updateTimer: (...args) => store.command(['updateTimer', ...args]),
    stopTimer: (end = new Date(), target, description, opts) =>
      store.command(['stopTimer', end, target, description, opts], opts?.operation),
    discardTimer: (...args) => store.command(['discardTimer', ...args]),
    setProjectFavorite: (...args) => store.command(['setProjectFavorite', ...args]),
    setDisplayName: (...args) => store.command(['setDisplayName', ...args]),
    recordWrappedViews: (...args) => store.command(['recordWrappedViews', ...args]),
    addFeatureSuggestion: (...args) => store.command(['addFeatureSuggestion', ...args]),
    setFeatureSuggestionVote: (...args) => store.command(['setFeatureSuggestionVote', ...args]),
    closeFeatureSuggestion: (...args) => store.command(['closeFeatureSuggestion', ...args]),
    setTeamTimeZone: (...args) => store.command(['setTeamTimeZone', ...args]),
    setMarkAiEntries: (...args) => store.command(['setMarkAiEntries', ...args]),
    importData: (...args) => store.command(['importData', ...args]),
    reassignEntries: (...args) => store.command(['reassignEntries', ...args]),
    shiftEntries: (...args) => store.command(['shiftEntries', ...args]),
  }
  return Object.assign(adapter, overrides)
}
