export const PRIVATE_CACHE_DB = 'workaddict-private-study-v1'
export const MAX_CACHE_BLOBS = 512
export const MAX_BLOB_BYTES = 48_000
export const MAX_BLOB_AGE_MS = 21 * 24 * 3_600_000
const STORE = 'ciphertext'

export interface EncryptedStudyRecord {
  version: 1
  savedAt: number
  iv: Uint8Array<ArrayBuffer>
  data: ArrayBuffer
}

let database: Promise<IDBDatabase> | undefined

function db() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(PRIVATE_CACHE_DB, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE).createIndex('savedAt', 'savedAt')
    }
    request.onsuccess = () => {
      const handle = request.result
      handle.onversionchange = () => { handle.close(); database = undefined }
      handle.onclose = () => { database = undefined }
      resolve(handle)
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Cache unavailable'))
  }).catch((error: unknown) => { database = undefined; throw error })
  return database
}

function requestResult<Value>(request: IDBRequest<Value>): Promise<Value> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

const pendingReads: { key: string; resolve: (value: unknown) => void; reject: (error: unknown) => void }[] = []

async function readBatch() {
  const pending = pendingReads.splice(0)
  try {
    const handle = await db()
    const store = handle.transaction(STORE).objectStore(STORE)
    const readRequested = () => {
      for (const { key, resolve, reject } of pending) void requestResult(store.get(key)).then(resolve, reject)
    }
    const scopes = new Set(pending.map(({ key }) => key.split(':')[0]))
    if (pending.length >= 32 && scopes.size === 1) {
      const prefix = `${pending[0]!.key.split(':')[0]}:`
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`)
      const requested = new Set<IDBValidKey>(pending.map(({ key }) => key))
      await new Promise<void>((resolve, reject) => {
        const lookup = store.getAllKeys(range, MAX_CACHE_BLOBS + 1)
        lookup.onerror = () => reject(lookup.error)
        lookup.onsuccess = () => {
          try {
            const keys = lookup.result
            if (keys.length > MAX_CACHE_BLOBS || keys.some((key) => !requested.has(key))) {
              readRequested()
              resolve()
              return
            }
            void requestResult(store.getAll(range, MAX_CACHE_BLOBS)).then((records) => {
              const byId = new Map(keys.map((key, index) => [key, records[index]]))
              for (const read of pending) read.resolve(byId.get(read.key))
              resolve()
            }, reject)
          } catch (error) { reject(error) }
        }
      })
    } else readRequested()
  } catch (error) {
    for (const read of pending) read.reject(error)
  }
}

async function write(run: (store: IDBObjectStore) => void) {
  const handle = await db()
  const transaction = handle.transaction(STORE, 'readwrite')
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error)
    run(transaction.objectStore(STORE))
  })
}

export const privateStudyDisk = {
  read(key: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
      pendingReads.push({ key, resolve, reject })
      if (pendingReads.length === 1) queueMicrotask(() => { void readBatch() })
    })
  },
  async store(records: ReadonlyMap<string, EncryptedStudyRecord>, now: number) {
    await write((store) => {
      for (const [key, record] of records) store.put(record, key)
      const count = store.count()
      count.onsuccess = () => {
        let overflow = Math.max(0, count.result - MAX_CACHE_BLOBS)
        const request = store.index('savedAt').openCursor()
        request.onsuccess = () => {
          const cursor = request.result
          if (!cursor) {
            if (overflow > 0) store.clear()
            return
          }
          if (overflow === 0 && Number(cursor.key) >= now - MAX_BLOB_AGE_MS) return
          cursor.delete()
          overflow = Math.max(0, overflow - 1)
          cursor.continue()
        }
      }
    })
  },
  async remove(key: string) { await write((store) => { store.delete(key) }) },
  async clear() { await write((store) => { store.clear() }) },
}
