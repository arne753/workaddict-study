import type { StudyCiphertext } from './vaultCrypto'
import { createBlobCache, type BlobCache, type BlobCacheDiagnostics } from '../../storage/github/blobCache'
import { gitBlobSha } from '../../storage/github/githubStore'
import { MAX_BLOB_AGE_MS, MAX_BLOB_BYTES, MAX_CACHE_BLOBS, privateStudyDisk, type EncryptedStudyRecord } from './privateStudyCacheDb'

const EPOCH_KEY = 'workaddict.private-study-cache-epoch.v1'
const UUID = /^[\da-f-]{36}$/i
const SHA = /^[\da-f]{40}$/
const DEADLINE_MS = 350

export interface StudyCacheAccess {
  identity: readonly [login: string, repository: string, branch: string]
  allowed: () => boolean
  seal: (context: string, text: string) => Promise<StudyCiphertext | undefined>
  open: (context: string, ciphertext: StudyCiphertext) => Promise<string | undefined>
}

function epoch(create = false) {
  try {
    const current = localStorage.getItem(EPOCH_KEY)
    if (current && UUID.test(current)) return current
    if (!create) return null
    const id = crypto.randomUUID()
    localStorage.setItem(EPOCH_KEY, id)
    return localStorage.getItem(EPOCH_KEY) === id ? id : null
  } catch { return null }
}

export async function purgePrivateStudyCache(): Promise<boolean> {
  let invalidated: boolean
  try { localStorage.removeItem(EPOCH_KEY); invalidated = localStorage.getItem(EPOCH_KEY) === null } catch { invalidated = false }
  const removed = await withDeadline(privateStudyDisk.clear().then(() => true)).catch(() => false)
  return invalidated || removed === true
}

function withDeadline<Value>(task: Promise<Value>): Promise<Value | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), DEADLINE_MS)
    task.then((result) => { clearTimeout(timer); resolve(result) }, (error: unknown) => { clearTimeout(timer); reject(error) })
  })
}

function valid(value: unknown, now: number): value is EncryptedStudyRecord {
  if (!value || typeof value !== 'object') return false
  const record = value as Partial<EncryptedStudyRecord>
  return record.version === 1 && typeof record.savedAt === 'number' && record.savedAt <= now &&
    record.savedAt >= now - MAX_BLOB_AGE_MS && ArrayBuffer.isView(record.iv) && record.iv.byteLength === 12 &&
    Object.prototype.toString.call(record.data) === '[object ArrayBuffer]' &&
    (record.data?.byteLength ?? 0) >= 16 && (record.data?.byteLength ?? Infinity) <= MAX_BLOB_BYTES + 16
}

type ActiveAccess = { scope: string; epoch: string; access: StudyCacheAccess }

export function createPrivateStudyCache(): BlobCache & { activate(access: StudyCacheAccess): Promise<void>; disable(): void } {
  const memory = createBlobCache({ persist: false })
  const encoder = new TextEncoder()
  let active: ActiveAccess | undefined
  let unavailable = false
  let diskHits = 0
  let diskMisses = 0
  let flushing: ReturnType<typeof setTimeout> | undefined
  const backlog = new Map<string, EncryptedStudyRecord>()
  const memoryOnlyHistory = new Map<string, string>()
  const eligible = (candidate: ActiveAccess | undefined): candidate is ActiveAccess => Boolean(candidate && candidate === active &&
    !unavailable && candidate.access.allowed() && epoch() === candidate.epoch)

  const disable = () => {
    active = undefined
    clearTimeout(flushing)
    flushing = undefined
    backlog.clear()
    memoryOnlyHistory.clear()
  }
  const flush = (candidate: ActiveAccess) => {
    flushing = undefined
    if (!eligible(candidate)) { backlog.clear(); return }
    const records = new Map(backlog)
    backlog.clear()
    void privateStudyDisk.store(records, Date.now()).catch(() => { unavailable = true })
  }
  const persistHistory = async (candidate: ActiveAccess, sha: string, text: string) => {
    if (!eligible(candidate) || encoder.encode(text).byteLength > MAX_BLOB_BYTES) return
    const context = `${candidate.scope}:${sha}`
    if (await gitBlobSha(text) !== sha || !eligible(candidate)) return
    const sealed = await candidate.access.seal(context, text)
    if (!sealed || !eligible(candidate)) return
    if (backlog.size < MAX_CACHE_BLOBS) backlog.set(context, { ...sealed, version: 1, savedAt: Date.now() })
    flushing ??= setTimeout(() => flush(candidate), 12)
  }
  const promoteHistory = async (candidate: ActiveAccess) => {
    while (eligible(candidate) && memoryOnlyHistory.size) {
      const batch = []
      for (const [sha, text] of memoryOnlyHistory) {
        memoryOnlyHistory.delete(sha)
        batch.push(persistHistory(candidate, sha, text).catch(() => {}))
        if (batch.length === 8) break
      }
      await Promise.all(batch)
    }
  }

  return {
    async activate(access) {
      try {
        if (!access.allowed() || !globalThis.crypto?.subtle || !globalThis.indexedDB) return
        const generation = epoch(true)
        if (!generation) return
        const digest = await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify([generation, ...access.identity])))
        if (!access.allowed() || generation !== epoch()) return
        const scope = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
        if (active) disable()
        active = { scope, epoch: generation, access }
        void promoteHistory(active)
      } catch { return }
    },
    async get(sha, history = false) {
      const hit = await memory.get(sha)
      if (hit !== undefined || !history || !SHA.test(sha) || !eligible(active)) return hit
      const candidate = active
      const context = `${candidate.scope}:${sha}`
      try {
        const record = await withDeadline(privateStudyDisk.read(context))
        if (eligible(candidate) && valid(record, Date.now())) {
          const text = await withDeadline(candidate.access.open(context, record))
          if (text !== undefined && await gitBlobSha(text) === sha && eligible(candidate)) {
            diskHits += 1
            await memory.set(sha, text)
            return text
          }
        }
        if (record !== undefined) void privateStudyDisk.remove(context).catch(() => {})
      } catch {
        void privateStudyDisk.remove(context).catch(() => {})
      }
      diskMisses += 1
      return undefined
    },
    async set(sha, text, history = false) {
      await memory.set(sha, text)
      if (!history || !SHA.test(sha) || text.length > MAX_BLOB_BYTES) return
      const candidate = active
      if (eligible(candidate)) {
        memoryOnlyHistory.delete(sha)
        void persistHistory(candidate, sha, text).catch(() => {})
      } else if (!candidate && !unavailable && memoryOnlyHistory.size < MAX_CACHE_BLOBS) {
        memoryOnlyHistory.set(sha, text)
      }
    },
    async clear() {
      disable()
      diskHits = 0
      diskMisses = 0
      await memory.clear()
      await purgePrivateStudyCache()
    },
    disable,
    diagnostics(): BlobCacheDiagnostics {
      return { ...(memory.diagnostics?.() ?? { entries: 0, bytes: 0, hits: 0, misses: 0 }),
        mode: eligible(active) ? 'encrypted' : 'memory', diskHits, diskMisses }
    },
  }
}
