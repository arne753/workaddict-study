import { QueryClient } from '@tanstack/react-query'
import { act, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { DateRange } from '../../domain/types'
import '../../i18n'
import { createBlobCache } from '../../storage/github/blobCache'
import { FakeGitHub } from '../../storage/github/fakeGitHub'
import { createGitHubAdapter } from '../../storage/github/githubAdapter'
import { renderWithSession } from '../../test/renderWithSession'
import { keys, useAllEntries, useEntries, useTimers } from './hooks'

const feature = vi.hoisted(() => ({ wrapped: false }))
vi.mock('../wrapped/visibility', () => ({ get weeklyWrappedEnabled() { return feature.wrapped } }))

function StatisticsQueries() {
  useAllEntries()
  useTimers()
  return null
}

function TrackerQueries({ range }: { range: DateRange }) {
  useEntries(range)
  useTimers()
  return null
}

it.each([
  { route: 'Statistics', wrapped: false, replace: false },
  { route: 'Statistics', wrapped: false, replace: true },
  { route: 'Tracker', wrapped: true, replace: false },
  { route: 'Tracker', wrapped: true, replace: true },
])('refreshes stale $route history on a remote timer stop (Wrapped: $wrapped, replacement cached: $replace)', async ({ wrapped, replace }) => {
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
  const range = { from: new Date(started - 600_000), to: new Date(started + 600_000) }
  const key = wrapped ? keys.entriesRange(range) : keys.entriesAll
  const fetch = github.fetch
  github.fetch = (input, init) => {
    if (String(input).includes('/git/trees/')) instant = Math.max(instant, started + 1_000)
    return fetch(input, init)
  }
  try {
    feature.wrapped = wrapped
    const viewer = adapter('viewer-token', 2_000)
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    await renderWithSession(wrapped ? <TrackerQueries range={range} /> : <StatisticsQueries />, viewer, client)
    await waitFor(() => {
      expect(client.getQueryData(key)).toEqual(wrapped ? [] : { entries: [] })
      expect(client.getQueryData(keys.timers)).toMatchObject([{ description: 'Synthetic study' }])
    })
    if (wrapped && replace) client.removeQueries({ queryKey: keys.studyTimerSnapshot, exact: true })
    await writer.stopTimer()
    const replacement = replace ? (await writer.startTimer({ description: 'Replacement', projectId: null, tagIds: [] })).timer : null
    if (replacement) await act(async () => { client.setQueryData(keys.timers, [replacement]) })
    instant = started + 2_100
    expect(await viewer.listAllEntries()).toEqual([])
    await act(async () => { await client.refetchQueries({ queryKey: keys.timers, exact: true }) })
    expect(client.getQueryData(keys.timers)).toEqual(replacement ? [replacement] : [])
    const completed = [{ description: 'Synthetic study' }]
    await waitFor(() => expect(client.getQueryData(key)).toMatchObject(wrapped ? completed : { entries: completed }))
    const snapshot = client.getQueryData(keys.studyTimerSnapshot)
    if (wrapped) expect(snapshot).toMatchObject({ timers: replacement ? [replacement] : [] })
    else expect(snapshot).toBeUndefined()
  } finally {
    feature.wrapped = false
    clock.mockRestore()
  }
})
