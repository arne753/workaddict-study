import { cloudOrigin } from '../data/cloud'
import { isStorageError, type StorageAdapter } from '../../storage'

type Listener = (adapter?: StorageAdapter, workspaceRevoked?: boolean) => void
const listeners = new Set<Listener>()

/** Called by the query/mutation caches for every failed request. */
export function reportError(error: unknown, adapter?: StorageAdapter) {
  if (cloudOrigin && isStorageError(error, 'notFound')) listeners.forEach((listener) => listener(adapter, true))
  if (isStorageError(error, 'auth')) listeners.forEach((listener) => listener(adapter))
}

export function onAuthExpired(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
