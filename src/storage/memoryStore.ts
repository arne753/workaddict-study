import type { Member } from '../domain/types'
import { StorageError } from './errors'
import { referencesDeletedProject, sameProjectDeletionSnapshot } from './projectDeletion'
import { RepoAdapter } from './repoAdapter'
import type { Collaborator, FileStore, Identity } from './types'

/** In-memory FileStore: used by tests and the local demo mode. */
export class MemoryFileStore implements FileStore {
  private files = new Map<string, { json: string; version: number }>()
  private counter = 0
  private deletedProjects = new Set<string>()
  private deletionBackup?: { snapshot: string; deletedProjects: Set<string>; after: number }

  constructor(initial?: Record<string, unknown>) {
    for (const [path, data] of Object.entries(initial ?? {})) this.put(path, JSON.stringify(data))
  }

  private put(path: string, json: string) {
    this.files.set(path, { json, version: ++this.counter })
  }

  private encodeWrite(path: string, data: unknown, deleted = this.deletedProjects) {
    const json = JSON.stringify(data)
    if (deleted.size && referencesDeletedProject(path, JSON.parse(json), deleted)) throw new StorageError('projectNotAssigned')
    return json
  }

  private fileVersions() {
    return new Map([...this.files].map(([path, file]) => [path, String(file.version)]))
  }

  async listFiles(): Promise<Map<string, string>> {
    return this.fileVersions()
  }

  async read<T>(path: string): Promise<T | null> {
    const f = this.files.get(path)
    return f ? (JSON.parse(f.json) as T) : null
  }

  async write<T>(path: string, fn: (current: T | null) => T): Promise<T> {
    const current = this.files.get(path)
    const next = fn(current ? JSON.parse(current.json) as T : null)
    const json = this.encodeWrite(path, next)
    this.put(path, json)
    return JSON.parse(json) as T
  }

  async writeMany(
    files: Map<string, unknown>,
    _message: string,
    prepare?: Parameters<FileStore['writeMany']>[2],
    onConflict?: () => void,
  ): Promise<void> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const version = this.counter
      const deletes = (await prepare?.(() => this.listFiles())) ?? []
      if (version !== this.counter) {
        onConflict?.()
        continue
      }
      const staged = [...files].map(([path, data]) => ({ path, json: this.encodeWrite(path, data) }))
      for (const path of deletes) if (this.files.delete(path)) this.counter++
      for (const { path, json } of staged) this.put(path, json)
      return
    }
    throw new StorageError('conflict')
  }

  invalidate(): void {}
  async commitIsolatedProjectDeletion(writes: Map<string, unknown>, expected: Map<string, string>, projectIds: readonly string[]) {
    if (!sameProjectDeletionSnapshot(this.fileVersions(), expected)) throw new StorageError('conflict')
    const snapshot = JSON.stringify(this.dump())
    const restored = new MemoryFileStore(JSON.parse(snapshot))
    if (JSON.stringify(restored.dump()) !== snapshot) throw new StorageError('corruptData')
    const deleted = new Set([...this.deletedProjects, ...projectIds])
    const staged = [...writes].map(([path, data]) => ({ path, json: this.encodeWrite(path, data, deleted) }))
    for (const { path, json } of staged) this.put(path, json)
    this.deletionBackup = { snapshot, deletedProjects: this.deletedProjects, after: this.counter }
    this.deletedProjects = deleted
  }
  restoreProjectDeletionBackup() {
    const backup = this.deletionBackup
    if (!backup || this.counter !== backup.after) throw new StorageError('conflict')
    const restored = new MemoryFileStore(JSON.parse(backup.snapshot))
    this.files = new Map([...restored.files].map(([path, contents]) => [path, { ...contents, version: ++this.counter }]))
    this.deletedProjects = backup.deletedProjects
    this.deletionBackup = undefined
  }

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
