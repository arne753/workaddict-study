import { isStorageError, type StorageAdapter } from '../../storage'

type Listener = (adapter?: StorageAdapter) => void
const listeners = new Set<Listener>()

/** Called by the query/mutation caches for every failed request. */
export function reportError(error: unknown, adapter?: StorageAdapter) {
  if (isStorageError(error, 'auth')) listeners.forEach((listener) => listener(adapter))
}

export function onAuthExpired(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
