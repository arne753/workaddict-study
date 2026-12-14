import { QueryClient, type QueryKey } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StorageError } from '../../storage/errors'
import { keys } from '../data/hooks'
import { observeSyncFailures, type SyncFailure } from './syncDiagnostics'

const syntheticSecret = 'synthetic-only private description and header'

function queryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

async function fail(client: QueryClient, queryKey: QueryKey, error = new StorageError('timeout', syntheticSecret)) {
  await expect(client.fetchQuery({ queryKey, queryFn: async () => { throw error } })).rejects.toBe(error)
}

describe('recent sync diagnostics', () => {
  afterEach(() => vi.restoreAllMocks())

  it('retains the allowlisted failure after recovery and never preserves the message or query arguments', async () => {
    const client = queryClient()
    const observedAt = Date.UTC(2026, 9, 28, 15)
    vi.spyOn(Date, 'now').mockReturnValue(observedAt)
    const stop = observeSyncFailures(client)
    const historyWindow = keys.entriesRange({ from: new Date('2026-10-25'), to: new Date('2026-11-02') })
    try {
      await fail(client, historyWindow)
      await client.fetchQuery({ queryKey: historyWindow, queryFn: async () => ['recovered'] })
      const failures = client.getQueryData<readonly SyncFailure[]>(keys.syncDiagnostics)
      expect(failures).toEqual([{ source: 'history', kind: 'timeout', at: observedAt }])
      expect(JSON.stringify(failures)).not.toContain(syntheticSecret)
      expect(client.getQueryState(historyWindow)?.error).toBeNull()
      await fail(client, ['unrelated', syntheticSecret])
      expect(client.getQueryData(keys.syncDiagnostics)).toEqual(failures)
      client.clear()
      expect(client.getQueryData(keys.syncDiagnostics)).toBeUndefined()
    } finally { stop(); client.clear() }
  })

  it('includes existing errors without double counting, bounds the log and stops on unsubscribe', async () => {
    const client = queryClient()
    let tick = Date.UTC(2026, 9, 28, 15)
    vi.spyOn(Date, 'now').mockImplementation(() => tick)
    await fail(client, keys.workspace, new StorageError('offline', syntheticSecret))
    const first = observeSyncFailures(client)
    first()
    const stop = observeSyncFailures(client)
    try {
      expect(client.getQueryData(keys.syncDiagnostics)).toEqual([{ source: 'workspace', kind: 'offline', at: tick }])
      for (let index = 0; index < 10; index += 1) {
        tick += 1000
        await fail(client, keys.timers, new StorageError('rateLimit', syntheticSecret))
      }
      const failures = client.getQueryData<readonly SyncFailure[]>(keys.syncDiagnostics)
      expect(failures).toHaveLength(8)
      expect(failures?.[0]).toEqual({ source: 'timers', kind: 'limited', at: tick })
      stop()
      tick += 1000
      await fail(client, keys.members)
      expect(client.getQueryData(keys.syncDiagnostics)).toEqual(failures)
    } finally { stop(); client.clear() }
  })
})
