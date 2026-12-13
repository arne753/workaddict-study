import { QueryClient, useQueryClient } from '@tanstack/react-query'
import { act, render, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionQueries } from '../../app/SessionQueries'
import type { RunningTimer } from '../../domain/types'
import '../../i18n'
import { createMemoryAdapter, MemoryFileStore, type StorageAdapter } from '../../storage'
import { fakeAuth } from '../../test/fakeAuth'
import { renderWithSession } from '../../test/renderWithSession'
import { AuthContext } from '../auth/AuthContext'
import { useTimerTitle } from './useTimerTitle'
import { keys } from '../data/hooks'

const alice = { login: 'alice', avatarUrl: null }
const bob = { login: 'bob', avatarUrl: null }

function timer(login: string, msAgo: number): RunningTimer {
  const start = new Date(Date.now() - msAgo).toISOString()
  return { id: `t-${login}`, login, start, description: '', projectId: null, tagIds: [] }
}

function Probe() {
  useTimerTitle()
  return null
}

async function setup(timers: RunningTimer[]) {
  const files: Record<string, unknown> = {}
  for (const t of timers) files[`timers/${t.login}.json`] = t
  const adapter = createMemoryAdapter(alice, {
    store: new MemoryFileStore(files),
    collaborators: [alice, bob],
    admins: ['alice'],
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = await renderWithSession(<Probe />, adapter, qc)
  return { adapter, view, qc }
}

describe('timer in the tab title', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    document.title = 'Workaddict'
  })

  it('observes cache updates without replacing the existing timer query function', async () => {
    const { qc } = await setup([])
    const read = vi.fn(async () => [timer('alice', 120_000)])
    await act(async () => { await qc.fetchQuery({ queryKey: keys.timers, queryFn: read }) })
    await waitFor(() => expect(document.title).toMatch(/00:02:\d\d/))
    await act(async () => { await qc.refetchQueries({ queryKey: keys.timers, exact: true }) })
    expect(read).toHaveBeenCalledTimes(2)
    expect(qc.getQueryState(keys.timers)?.status).toBe('success')
  })

  it('shows the elapsed time of the own running timer', async () => {
    document.title = 'Normal'
    const own = timer('alice', (3600 + 23 * 60 + 45) * 1000)
    const { qc } = await setup([])
    await act(async () => qc.setQueryData(keys.timers, [own]))
    await waitFor(() => expect(document.title).toMatch(/^01:23:4\d — No project \| Workaddict$/))
  })

  it('restores the title when the timer stops and on unmount', async () => {
    document.title = 'Normal'
    const { view, qc } = await setup([])
    const own = timer('alice', 60_000)
    await act(async () => qc.setQueryData(keys.timers, [own]))
    await waitFor(() => expect(document.title).toMatch(/^00:01:/))
    await act(async () => qc.setQueryData(keys.timers, []))
    await waitFor(() => expect(document.title).toBe('Normal'))
    await act(async () => qc.setQueryData(keys.timers, [own]))
    await waitFor(() => expect(document.title).toMatch(/^00:01:/))
    view.unmount()
    expect(document.title).toBe('Normal')
  })

  it('does not keep a title from the previous workspace for the same login', async () => {
    function ConfirmedTimer({ own }: { own?: RunningTimer }) {
      const client = useQueryClient()
      useEffect(() => {
        if (own) client.setQueryData(keys.timers, [own])
      }, [client, own])
      return <Probe />
    }
    const workspace = (adapter: StorageAdapter, own?: RunningTimer) => (
      <AuthContext.Provider value={fakeAuth({ status: 'ready', session: { mode: 'demo' }, adapter, user: alice })}>
        <SessionQueries><ConfirmedTimer own={own} /></SessionQueries>
      </AuthContext.Provider>
    )
    document.title = 'Normal'
    const { rerender } = render(workspace(createMemoryAdapter(alice), timer('alice', 60_000)))
    await waitFor(() => expect(document.title).toMatch(/^00:01:/))
    rerender(workspace(createMemoryAdapter(alice)))
    await waitFor(() => expect(document.title).toBe('Normal'))
  })

  it("ignores another member's timer", async () => {
    document.title = 'Normal'
    const { qc } = await setup([])
    await act(async () => qc.setQueryData(keys.timers, [timer('bob', 60_000), { ...timer('alice', 60_000), id: 'pending' }]))
    expect(document.title).toBe('Normal')
  })

  it('shows the confirmed project and catches up on focus without making a request', async () => {
    const { adapter, qc } = await setup([])
    const requests = vi.spyOn(adapter, 'listTimers')
    const now = Date.now()
    const time = vi.spyOn(Date, 'now').mockReturnValue(now)
    const own = { ...timer('alice', 60_000), projectId: 'math' }
    await act(async () => {
      qc.setQueryData(keys.workspace, { projects: [{ id: 'math', name: 'Applied Mathematics', color: '#333', archived: false }], tags: [] })
      qc.setQueryData(keys.timers, [own])
    })
    await waitFor(() => expect(document.title).toBe('00:01:00 — Applied Mathematics | Workaddict'))
    time.mockReturnValue(now + 128_000)
    window.dispatchEvent(new Event('focus'))
    expect(document.title).toBe('00:03:08 — Applied Mathematics | Workaddict')
    await act(async () => qc.setQueryData(keys.timers, [{ ...own, projectId: null }]))
    await waitFor(() => expect(document.title).toBe('00:03:08 — No project | Workaddict'))
    expect(requests).not.toHaveBeenCalled()
  })
})
