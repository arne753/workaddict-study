import { QueryClient } from '@tanstack/react-query'
import { act, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import '../../i18n'
import { createBlobCache } from '../../storage/github/blobCache'
import { FakeGitHub } from '../../storage/github/fakeGitHub'
import { createGitHubAdapter } from '../../storage/github/githubAdapter'
import { renderWithSession } from '../../test/renderWithSession'
import { keys, useAllEntries, useTimers } from './hooks'

function StatisticsQueries() {
  useAllEntries()
  useTimers()
  return null
}

it.each([false, true])('refreshes stale history on a remote timer stop while Wrapped is disabled (replacement cached: %s)', async (replace) => {
  const github = new FakeGitHub()
  github.users = { 'writer-token': 'alice', 'viewer-token': 'bob' }
  github.admins.add('alice')
  const adapter = (token: string, treeTtlMs: number) => createGitHubAdapter({
    token, owner: github.owner, repo: github.repo, branch: 'main', fetchFn: github.fetch,
    cache: createBlobCache({ persist: false }), treeTtlMs,
  })
  const writer = adapter('writer-token', 0)
  await writer.init()
  const started = Date.now()
  await writer.startTimer({ description: 'Synthetic study', projectId: null, tagIds: [] }, new Date(started - 60_000))
  let instant = started
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => instant)
  const fetch = github.fetch
  github.fetch = (input, init) => {
    if (String(input).includes('/git/trees/')) instant = Math.max(instant, started + 1_000)
    return fetch(input, init)
  }
  try {
    const viewer = adapter('viewer-token', 2_000)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    await renderWithSession(<StatisticsQueries />, viewer, client)
    await waitFor(() => {
      expect(client.getQueryData(keys.entriesAll)).toEqual({ entries: [] })
      expect(client.getQueryData(keys.timers)).toMatchObject([{ description: 'Synthetic study' }])
    })
    await writer.stopTimer()
    const replacement = replace ? (await writer.startTimer({ description: 'Replacement', projectId: null, tagIds: [] })).timer : null
    if (replacement) await act(async () => { client.setQueryData(keys.timers, [replacement]) })
    instant = started + 2_100
    expect(await viewer.listAllEntries()).toEqual([])
    await act(async () => { await client.refetchQueries({ queryKey: keys.timers, exact: true }) })
    expect(client.getQueryData(keys.timers)).toEqual(replacement ? [replacement] : [])
    await waitFor(() => expect(client.getQueryData(keys.entriesAll)).toMatchObject({ entries: [{ description: 'Synthetic study' }] }))
    expect(client.getQueryData(keys.studyTimerSnapshot)).toBeUndefined()
  } finally { clock.mockRestore() }
})
