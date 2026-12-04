import type { Member } from '../domain/types'
import { StorageError } from './errors'
import { RepoAdapter } from './repoAdapter'
import type { Collaborator, FileStore, Identity } from './types'

/** In-memory FileStore: used by tests and the local demo mode. */
export class MemoryFileStore implements FileStore {
  private files = new Map<string, { json: string; version: number }>()
  private counter = 0

  constructor(initial?: Record<string, unknown>) {
    for (const [path, data] of Object.entries(initial ?? {})) this.put(path, data)
  }

  private put(path: string, data: unknown) {
    this.files.set(path, { json: JSON.stringify(data), version: ++this.counter })
  }

  async listFiles(): Promise<Map<string, string>> {
    return new Map([...this.files].map(([p, f]) => [p, String(f.version)]))
  }

  async read<T>(path: string): Promise<T | null> {
    const f = this.files.get(path)
    return f ? (JSON.parse(f.json) as T) : null
  }

  async write<T>(path: string, fn: (current: T | null) => T): Promise<T> {
    const current = this.files.get(path)
    const next = fn(current ? JSON.parse(current.json) as T : null)
    this.put(path, next)
    return JSON.parse(JSON.stringify(next)) as T
  }

  async writeMany(
    files: Map<string, unknown>,
    _message: string,
    prepare?: Parameters<FileStore['writeMany']>[2],
  ): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const version = this.counter
      const deletes = (await prepare?.(() => this.listFiles())) ?? []
      if (version !== this.counter) continue
      for (const path of deletes) if (this.files.delete(path)) this.counter++
      for (const [path, data] of files) this.put(path, data)
      return
    }
    throw new StorageError('conflict')
  }

  invalidate(): void {}

  /** Raw file contents, for tests and debugging. */
  dump(): Record<string, unknown> {
    return Object.fromEntries([...this.files].map(([p, f]) => [p, JSON.parse(f.json)]))
  }
}

export class StaticIdentity implements Identity {
  constructor(
    private readonly me: Member,
    private readonly collaborators: Member[] | null = null,
    private readonly admins: ReadonlySet<string> = new Set(),
  ) {}
  async getCurrentUser() {
    return this.me
  }
  async listCollaborators(): Promise<Collaborator[] | null> {
    return this.collaborators?.map((m) => ({ ...m, admin: this.admins.has(m.login) })) ?? null
  }
  async isAdmin() {
    return this.admins.has(this.me.login)
  }
}

export function createMemoryAdapter(
  me: Member,
  opts?: {
    store?: MemoryFileStore
    collaborators?: Member[] | null
    admins?: string[]
    client?: string
  },
): RepoAdapter {
  return new RepoAdapter(
    opts?.store ?? new MemoryFileStore(),
    new StaticIdentity(me, opts?.collaborators ?? null, new Set(opts?.admins ?? [])),
    { client: opts?.client },
  )
}
