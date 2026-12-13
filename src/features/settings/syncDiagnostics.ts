import { useQueryClient, type Query, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { useEffect } from 'react'
import type { StorageAdapter } from '../../storage'
import { keys } from '../data/hooks'
import { queryFailure } from './diagnosticData'

const MAX_FAILURES = 8

type SyncSource = 'history' | 'timers' | 'workspace' | 'members'

export interface SyncFailure {
  readonly source: SyncSource
  readonly kind: ReturnType<typeof queryFailure>
  readonly at: number
}

function syncSource(queryKey: QueryKey): SyncSource | undefined {
  if (queryKey[0] === keys.entries[0] && (queryKey[1] === keys.entriesAll[1] || queryKey.length === 3)) return 'history'
  if (queryKey.length !== 1) return undefined
  if (queryKey[0] === keys.workspace[0]) return 'workspace'
  if (queryKey[0] === keys.members[0]) return 'members'
  if (queryKey[0] === keys.timers[0]) return 'timers'
}

export function observeSyncFailures(client: QueryClient) {
  client.setQueryDefaults(keys.syncDiagnostics, { gcTime: Infinity })
  const record = (query: Query) => {
    const source = syncSource(query.queryKey)
    const { error, errorUpdatedAt: at } = query.state
    if (!source || query.state.status !== 'error' || !at) return
    const kind = queryFailure(error)
    const observed: SyncFailure = { source, kind, at }
    client.setQueryData<readonly SyncFailure[]>(keys.syncDiagnostics, (prior = []) => {
      if (prior.some((failure) => failure.at === at && failure.source === source && failure.kind === kind)) return prior
      return [observed, ...prior].sort((first, second) => second.at - first.at).slice(0, MAX_FAILURES)
    })
  }
  const queries = client.getQueryCache()
  for (const query of queries.getAll()) record(query)
  return queries.subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'error') record(event.query)
  })
}

export function useSyncDiagnostics(adapter: StorageAdapter, enabled: boolean) {
  const client = useQueryClient()
  useEffect(() => enabled ? observeSyncFailures(client) : undefined, [adapter, client, enabled])
}
