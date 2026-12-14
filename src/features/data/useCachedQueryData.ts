import { useQueryClient, type QueryKey } from '@tanstack/react-query'
import { useCallback, useSyncExternalStore } from 'react'

export function useCachedQueryData<T>(key: QueryKey): T | undefined {
  const client = useQueryClient()
  const subscribe = useCallback((notify: () => void) => client.getQueryCache().subscribe(notify), [client])
  const snapshot = useCallback(() => client.getQueryData<T>(key), [client, key])
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
