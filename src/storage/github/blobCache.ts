import { clear, createStore, get, set, type UseStore } from 'idb-keyval'

/**
 * Content-addressed cache: blob SHA → file text. A SHA always maps to the same content,
 * so entries never go stale. Falls back to memory if IndexedDB is unavailable.
 */
export interface BlobCache {
  get(sha: string, history?: boolean): Promise<string | undefined>
  set(sha: string, text: string, history?: boolean): Promise<void>
  clear(): Promise<void>
  diagnostics?(): BlobCacheDiagnostics
}
export interface BlobCacheDiagnostics {
  mode: 'memory' | 'persistent' | 'encrypted'
  entries: number
  bytes: number
  hits: number
  misses: number
  diskHits?: number
  diskMisses?: number
}

let idbStore: UseStore | null = null
function store(): UseStore {
  idbStore ??= createStore('workaddict-cache', 'blobs')
  return idbStore
}

/**
 * With `persist: false` the cache lives in memory only, so no repository content is left on
 * disk after the session (used unless the vault stays unlocked on this device).
 */
export function createBlobCache(opts: { persist?: boolean } = {}): BlobCache {
  const persist = opts.persist ?? true
  const memory = new Map<string, string>()
  const encoder = new TextEncoder()
  let bytes = 0
  let hits = 0
  let misses = 0
  const remember = (sha: string, text: string) => {
    const previous = memory.get(sha)
    bytes += encoder.encode(text).byteLength - (previous === undefined ? 0 : encoder.encode(previous).byteLength)
    memory.set(sha, text)
  }
  return {
    async get(sha) {
      const hit = memory.get(sha)
      if (hit !== undefined) { hits += 1; return hit }
      if (!persist) { misses += 1; return undefined }
      try {
        const v = await get<string>(sha, store())
        if (v !== undefined) { hits += 1; remember(sha, v); return v }
      } catch {
        misses += 1
        return undefined
      }
      misses += 1
      return undefined
    },
    async set(sha, text) {
      remember(sha, text)
      if (!persist) return
      try {
        await set(sha, text, store())
      } catch {
        // IndexedDB unavailable (private mode etc.): memory cache only
      }
    },
    async clear() {
      memory.clear()
      bytes = 0
      hits = 0
      misses = 0
      if (!persist) return
      try {
        await clear(store())
      } catch {
        // ignore
      }
    },
    diagnostics: () => ({ mode: persist ? 'persistent' : 'memory', entries: memory.size, bytes, hits, misses }),
  }
}

/** Removes all cached repository data from this browser (on sign-out, and on startup without a stored key). */
export async function clearBlobCache(): Promise<void> {
  try {
    await clear(store())
  } catch {
    // ignore
  }
}
