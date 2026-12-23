import { isStorageError, StorageError } from '../errors'
import type { FileStore } from '../types'
import { decodeBase64, encodeBase64 } from './base64'
import type { BlobCache } from './blobCache'
import type { GitHubClient } from './client'

interface TreeResponse {
  tree: { path: string; type: string; sha: string; size?: number }[]
  truncated: boolean
}

interface DirectoryItem {
  path: string
  type: string
  sha: string
  size?: number
}

interface BlobResponse {
  content: string
  encoding: string
}

interface PutResponse {
  content: { sha: string }
  commit?: { sha: string; parents?: { sha: string }[] }
}

interface RefResponse {
  object: { sha: string }
}

interface CommitResponse {
  sha: string
  tree: { sha: string }
}

/** Git blob SHA-1 of a text, as GitHub computes it ("blob <bytes>\0<content>"). */
export async function gitBlobSha(text: string): Promise<string> {
  const body = new TextEncoder().encode(text)
  const header = new TextEncoder().encode(`blob ${body.length}\0`)
  const bytes = new Uint8Array(header.length + body.length)
  bytes.set(header)
  bytes.set(body, header.length)
  const digest = await crypto.subtle.digest('SHA-1', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function parseJson<T>(text: string, path: string): T {
  try {
    return JSON.parse(text) as T
  } catch {
    throw new StorageError('corruptData', `${path} is not valid JSON`, { path })
  }
}

export const MAX_WRITE_RETRIES = 3
const WRITE_TIMEOUT_MS = 30_000

function createLimiter(limit: number) {
  let active = 0
  const queue: (() => void)[] = []
  const live: (() => void)[] = []
  return async <T>(task: () => Promise<T>, interactive: boolean): Promise<T> => {
    if (active < limit) active++
    else await new Promise<void>((resolve) => (interactive ? live : queue).push(resolve))
    try {
      return await task()
    } finally {
      const next = live.shift() ?? queue.shift()
      if (next) next()
      else active--
    }
  }
}

/**
 * Data files above this size are never downloaded. A month of one member's entries is a few KB;
 * a multi-MB file can only be damage or abuse and would freeze the tab and fill IndexedDB.
 */
export const MAX_FILE_BYTES = 2 * 1024 * 1024

export interface GitHubFileStoreOptions {
  client: GitHubClient
  owner: string
  repo: string
  branch: string
  cache: BlobCache
  requireExistingBranch?: boolean
  /** How long a fetched tree snapshot is reused (dedupes the burst of reads in one refresh). */
  treeTtlMs?: number
  /** Most blob requests in flight at once, across all concurrent reads. */
  maxConcurrentReads?: number
  sleep?: (ms: number) => Promise<void>
}

/**
 * FileStore backed by a GitHub repository.
 * Reads: a branch-head request tells whether anything changed; only then does one recursive
 * tree call list every file with its blob SHA. Contents are fetched per SHA (a few at a time)
 * and cached, so unchanged files are never downloaded twice.
 * Writes: Contents API with the current SHA; conflicts are retried with re-applied changes.
 */
export class GitHubFileStore implements FileStore {
  private tree: Promise<Map<string, string>> | null = null
  /** Blob SHA → size in bytes, from the tree listings seen so far. */
  private readonly sizes = new Map<string, number>()
  private treeExpiresAt = 0
  /** Head commit and file list of the last fetched tree, reused while the head is unchanged. */
  private snapshot: { commit: string; files: Map<string, string> } | null = null
  private timerSnapshot: { commit: string; files: Map<string, string> } | null = null
  private timerRead = 0
  private readonly timerVersions = new WeakMap<Map<string, string>, string>()
  private head: { expiresAt: number; pending: Promise<string | null> } | null = null
  private recentWrite?: { sha: string; parents: Set<string>; until: number }
  private readonly trees = new Map<string, Promise<Map<string, string>>>()
  private readonly timerTrees = new Map<string, Promise<Map<string, string>>>()
  private readonly blobs = new Map<string, Promise<string>>()
  private readonly base: string
  private readonly treeTtlMs: number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly limit: <T>(task: () => Promise<T>, interactive: boolean) => Promise<T>

  constructor(private readonly opts: GitHubFileStoreOptions) {
    this.base = `/repos/${encodeURIComponent(opts.owner)}/${encodeURIComponent(opts.repo)}`
    this.treeTtlMs = opts.treeTtlMs ?? 2000
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.limit = createLimiter(opts.maxConcurrentReads ?? 8)
  }

  invalidate(): void {
    this.tree = null
    this.head = null
  }

  private wrote(sha: string, parent?: string, change?: { path: string; version: string; text: string }) {
    const previous = this.recentWrite
    if (previous?.parents.has(sha) && Date.now() < previous.until) return
    this.invalidate()
    const parents = new Set(previous && previous.sha === parent && Date.now() < previous.until ? previous.parents : [])
    if (parent) parents.add(parent)
    this.recentWrite = { sha, parents, until: Date.now() + 8_000 }
    if (change) {
      const { path, version, text } = change
      this.sizes.set(version, new TextEncoder().encode(text).length)
      if (this.snapshot && this.snapshot.commit === parent) {
        this.snapshot = { commit: sha, files: new Map(this.snapshot.files).set(path, version) }
      }
      if (this.timerSnapshot && this.timerSnapshot.commit === parent) {
        const files = this.timerSnapshot.files
        this.timerSnapshot = { commit: sha, files: path.startsWith('timers/') ? new Map(files).set(path, version) : files }
      }
      this.timerRead += 1
      this.head = { expiresAt: Date.now() + this.treeTtlMs, pending: Promise.resolve(sha) }
    }
  }

  listFiles(fresh = false): Promise<Map<string, string>> {
    if (fresh || !this.tree || Date.now() >= this.treeExpiresAt) {
      const pending = this.fetchTree()
      this.tree = pending
      this.treeExpiresAt = Infinity
      void pending.then(() => {
        if (this.tree === pending) this.treeExpiresAt = Date.now() + this.treeTtlMs
      }, () => {
        if (this.tree === pending) this.tree = null
      })
    }
    return this.tree
  }

  async listFilesAtCurrentHead(separateRequest = false): Promise<Map<string, string>> {
    const commit = await this.fetchHead(separateRequest)
    return commit ? this.treeAt(commit) : new Map()
  }

  private latestHead(): Promise<string | null> {
    if (this.head && Date.now() < this.head.expiresAt) return this.head.pending
    const pending = this.fetchHead()
    const head = { expiresAt: Infinity, pending }
    this.head = head
    void pending.then(() => {
      head.expiresAt = Date.now() + this.treeTtlMs
    }, () => {
      if (this.head === head) this.head = null
    })
    return pending
  }

  private async fetchHead(separateRequest = false): Promise<string | null> {
    try {
      const path = `${this.base}/git/ref/heads/${encodeURIComponent(this.opts.branch)}`
      const ref = await (separateRequest
        ? this.opts.client.request<RefResponse>('GET', path, undefined, true)
        : this.opts.client.getConditional<RefResponse>(path))
      const observed = ref.object.sha
      const written = this.recentWrite
      if (written && Date.now() < written.until && written.parents.has(observed)) return written.sha
      if (written?.sha !== observed) this.recentWrite = undefined
      return observed
    } catch (e) {
      // An empty repository (409) or a missing branch (404) simply has no files yet.
      if (!this.opts.requireExistingBranch && (isStorageError(e, 'conflict') || isStorageError(e, 'notFound'))) return null
      throw e
    }
  }

  private async fetchTree(commit?: string): Promise<Map<string, string>> {
    const sha = commit ?? await this.latestHead()
    if (!sha) return new Map()
    return this.treeAt(sha)
  }

  private async treeAt(commit: string): Promise<Map<string, string>> {
    if (this.snapshot?.commit === commit) return this.snapshot.files
    const loading = this.trees.get(commit)
    if (loading) return loading
    const pending = this.loadTree(commit)
    this.trees.set(commit, pending)
    try {
      return await pending
    } finally {
      this.trees.delete(commit)
    }
  }

  private async loadTree(commit: string): Promise<Map<string, string>> {
    // By commit SHA, not branch name, so the list matches the head just checked.
    const res = await this.opts.client.get<TreeResponse>(
      `${this.base}/git/trees/${commit}?recursive=1`,
    )
    if (res.truncated) throw new StorageError('invalid', 'Repository tree exceeds GitHub listing limits')
    const blobs = res.tree.filter((t) => t.type === 'blob')
    for (const t of blobs) if (t.size !== undefined) this.sizes.set(t.sha, t.size)
    const files = new Map(blobs.map((t) => [t.path, t.sha]))
    this.snapshot = { commit, files }
    return files
  }

  async listTimerFiles(): Promise<Map<string, string>> {
    const read = ++this.timerRead
    const commit = await this.latestHead()
    if (!commit) return new Map()
    if (this.timerSnapshot?.commit === commit) {
      this.timerVersions.set(this.timerSnapshot.files, commit)
      return this.timerSnapshot.files
    }
    const pending = this.timerTrees.get(commit) ?? this.loadTimerTree(commit)
    this.timerTrees.set(commit, pending)
    try {
      const files = await pending
      this.timerVersions.set(files, commit)
      if (read === this.timerRead) this.timerSnapshot = { commit, files }
      return files
    } finally {
      this.timerTrees.delete(commit)
    }
  }

  getObservedTimerVersion(files?: Map<string, string>) {
    return files ? this.timerVersions.get(files) : this.timerSnapshot?.commit
  }

  private async loadTimerTree(commit: string): Promise<Map<string, string>> {
    const path = `${this.base}/contents/timers?ref=${encodeURIComponent(commit)}`
    const fromTree = async () => new Map([...(await this.treeAt(commit))].filter(([name]) => name.startsWith('timers/')))
    let files: Map<string, string>
    if (this.snapshot?.commit === commit) {
      files = await fromTree()
    } else {
      try {
        const items = await this.opts.client.get<DirectoryItem[]>(path)
        if (!Array.isArray(items) || items.length >= 1000) {
          files = await fromTree()
        } else {
          const blobs = items.filter((item) => item.type === 'file')
          for (const item of blobs) if (item.size !== undefined) this.sizes.set(item.sha, item.size)
          files = new Map(blobs.map((item) => [item.path, item.sha]))
        }
      } catch (error) {
        if (!isStorageError(error, 'notFound')) throw error
        files = new Map()
      }
    }
    return files
  }

  private async readText(sha: string, path: string): Promise<string> {
    if ((this.sizes.get(sha) ?? 0) > MAX_FILE_BYTES) {
      throw new StorageError('corruptData', `${path} is too large`, { path })
    }
    const loading = this.blobs.get(sha)
    if (loading) return loading
    const pending = this.loadBlob(sha, !path.startsWith('entries/'), /^entries\/[^/]+\/\d{4}-\d{2}\.json$/.test(path))
    this.blobs.set(sha, pending)
    try {
      return await pending
    } finally {
      this.blobs.delete(sha)
    }
  }

  private async loadBlob(sha: string, interactive: boolean, history: boolean): Promise<string> {
    const cached = await this.opts.cache.get(sha, history)
    if (cached !== undefined) return cached
    const blob = await this.limit(() => this.opts.client.get<BlobResponse>(`${this.base}/git/blobs/${sha}`), interactive)
    const text = blob.encoding === 'base64' ? decodeBase64(blob.content) : blob.content
    await this.opts.cache.set(sha, text, history)
    return text
  }

  async read<T>(path: string, snapshot?: Map<string, string>): Promise<T | null> {
    const sha = (snapshot ?? (await this.listFiles())).get(path)
    if (!sha) return null
    return parseJson<T>(await this.readText(sha, path), path)
  }

  async write<T>(path: string, fn: (current: T | null) => T, message: string, onCommit?: (version: string) => void): Promise<T> {
    const timer = /^timers\/[^/]+\.json$/.test(path)
    for (let attempt = 0; ; attempt++) {
      const files = await (timer ? this.listTimerFiles() : this.listFiles())
      const sha = files.get(path)
      const currentText = sha ? await this.readText(sha, path) : null
      const next = fn(currentText === null ? null : parseJson<T>(currentText, path))
      const nextText = `${JSON.stringify(next, null, 2)}\n`
      if (currentText === nextText || (currentText === null && next === null)) return next

      try {
        const res = await this.opts.client.request<PutResponse>(
          'PUT',
          `${this.base}/contents/${path.split('/').map(encodeURIComponent).join('/')}`,
          { branch: this.opts.branch, message, content: encodeBase64(nextText), ...(sha ? { sha } : {}) },
          false,
          timer ? WRITE_TIMEOUT_MS : undefined,
        )
        if (res.commit) {
          this.wrote(res.commit.sha, res.commit.parents?.[0]?.sha, { path, version: res.content.sha, text: nextText })
          onCommit?.(res.commit.sha)
        } else this.invalidate()
        await this.opts.cache.set(res.content.sha, nextText, /^entries\/[^/]+\/\d{4}-\d{2}\.json$/.test(path))
        return next
      } catch (e) {
        if (!isStorageError(e, 'conflict')) throw e
        this.invalidate()
        if (attempt >= MAX_WRITE_RETRIES) {
          throw new StorageError('conflict', `Could not save ${path} after ${attempt + 1} attempts`)
        }
        await this.sleep((attempt + 1) * 250 + Math.random() * 250)
      }
    }
  }

  /**
   * One commit via the Git Data API (ref → commit → tree → commit → ref), i.e. a constant
   * number of requests. The ref update is never forced, so a concurrent commit makes it fail
   * (422) and the whole write is re-prepared and retried.
   */
  async writeMany(
    files: Map<string, unknown>,
    message: string,
    prepare?: Parameters<FileStore['writeMany']>[2],
    onConflict?: () => void,
    observedTimerVersion?: string | true,
  ): Promise<void> {
    const branch = encodeURIComponent(this.opts.branch)
    const observed = observedTimerVersion === true ? this.getObservedTimerVersion() : observedTimerVersion
    const timeoutMs = observedTimerVersion ? WRITE_TIMEOUT_MS : undefined
    for (let attempt = 0; ; attempt++) {
      // An older poll can return the head before a timer started and make prepare() skip the write.
      const head = await this.fetchHead(true)
      if (!head) throw new StorageError('notFound', 'Cannot write to a missing branch')
      const deletes = ((await prepare?.(() => this.treeAt(head))) ?? []).filter((p) => !files.has(p))
      const texts = [...files].map(([path, data]) => ({ path, text: `${JSON.stringify(data, null, 2)}\n` }))
      if (!texts.length && !deletes.length) {
        // A no-op never reaches the non-forced ref update. Check it did not use a head older
        // than the one the timer view already read, even when GitHub itself returns a lagging ref.
        if (observed && observed !== head) {
          const compare = await this.opts.client.get<{ status: string }>(
            `${this.base}/compare/${encodeURIComponent(observed)}...${encodeURIComponent(head)}?per_page=1`,
          )
          if (compare.status !== 'ahead' && compare.status !== 'identical') {
            this.invalidate()
            throw new StorageError('conflict', 'Timer write could not confirm the current branch head')
          }
        }
        return
      }
      const parent = await this.opts.client.get<CommitResponse>(
        `${this.base}/git/commits/${head}`,
      )
      const tree = await this.opts.client.request<{ sha: string }>('POST', `${this.base}/git/trees`, {
        base_tree: parent.tree.sha,
        tree: [
          ...texts.map((f) => ({ path: f.path, mode: '100644', type: 'blob', content: f.text })),
          // sha: null removes the file from the base tree
          ...deletes.map((path) => ({ path, mode: '100644', type: 'blob', sha: null })),
        ],
      }, false, timeoutMs)
      const commit = await this.opts.client.request<{ sha: string }>(
        'POST',
        `${this.base}/git/commits`,
        { message, tree: tree.sha, parents: [head] },
        false,
        timeoutMs,
      )
      try {
        await this.opts.client.request('PATCH', `${this.base}/git/refs/heads/${branch}`, {
          sha: commit.sha,
          force: false,
        }, false, timeoutMs)
      } catch (e) {
        if (!isStorageError(e, 'conflict')) throw e
        onConflict?.()
        this.invalidate()
        if (attempt >= MAX_WRITE_RETRIES) {
          throw new StorageError('conflict', `Could not commit after ${attempt + 1} attempts`)
        }
        await this.sleep((attempt + 1) * 250 + Math.random() * 250)
        continue
      }
      this.wrote(commit.sha, head)
      // Seed the content-addressed cache so the next read does not download what we just wrote.
      await Promise.all(texts.map(async (file) => this.opts.cache.set(await gitBlobSha(file.text), file.text,
        /^entries\/[^/]+\/\d{4}-\d{2}\.json$/.test(file.path))))
      return
    }
  }
}
