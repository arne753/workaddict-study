import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import type { StorageAdapter } from '../../storage'
import { getGitHubTransportMetrics } from '../../storage/github/githubAdapter'
import { keys } from '../data/hooks'

export interface DashboardSample {
  durationMs: number
  requests: number
}

export function useDashboardDiagnostics(adapter: StorageAdapter, enabled: boolean) {
  const cache = useQueryClient()
  useEffect(() => {
    if (!enabled) return
    const state = getGitHubTransportMetrics(adapter)
    if (!state) return
    const started = performance.now()
    const requests = state.requests
    let active = true
    const record = () => {
      if (!active) return
      if (cache.getQueryData(keys.entriesAll) === undefined || cache.getQueryData(keys.timers) === undefined ||
        cache.getQueryData(keys.workspace) === undefined || cache.getQueryData(keys.members) === undefined) return
      active = false
      const current = getGitHubTransportMetrics(adapter)
      if (!current) return
      cache.setQueryData<DashboardSample[]>(keys.dashboardDiagnostics, (prior) => [
        { durationMs: Math.round(performance.now() - started), requests: Math.max(0, current.requests - requests) },
        ...(prior ?? []),
      ].slice(0, 5))
    }
    const start = requestAnimationFrame(record)
    const unsub = cache.getQueryCache().subscribe(record)
    return () => { active = false; cancelAnimationFrame(start); unsub() }
  }, [adapter, enabled, cache])
}
