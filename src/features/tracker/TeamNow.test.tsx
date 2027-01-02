import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { onlineManager, QueryClient } from '@tanstack/react-query'
import { addDays, format, setHours, startOfDay } from 'date-fns'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Member, RunningTimer } from '../../domain/types'
import '../../i18n'
import { createMemoryAdapter, MemoryFileStore, StorageError } from '../../storage'
import { renderWithSession } from '../../test/renderWithSession'
import { setDeviceZone } from '../../timeZone'
import { dashboardPeriodKey } from '../data/useStudyRange'
import { keys, patchEntries, useAllEntries, useTimers } from '../data/hooks'
import { TeamNow } from './TeamNow'
import { TrackerPage } from './TrackerPage'

vi.mock('../wrapped/visibility', () => ({ weeklyWrappedEnabled: true }))


const alice = { login: 'alice', avatarUrl: null } // owner → team leader
const bob = { login: 'bob', avatarUrl: null }
const carol = { login: 'carol', avatarUrl: null }

function timer(login: string, start: Date, description: string): RunningTimer {
  return {
    id: `t-${login}`,
    login,
    start: start.toISOString(),
    description,
    projectId: null,
    tagIds: [],
  }
}

function setup(me: Member, timers: RunningTimer[]) {
  const files: Record<string, unknown> = {}
  for (const t of timers) files[`timers/${t.login}.json`] = t
  const store = new MemoryFileStore(files)
  const adapter = createMemoryAdapter(me, {
    store,
    collaborators: [alice, bob, carol],
    admins: ['alice'],
  })
  return { adapter }
}

describe('team now block', () => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )

  it('allows workers to see descriptions but not stop or discard other timers', async () => {
    const { adapter } = setup(bob, [timer('carol', new Date(Date.now() - 60_000), 'Review')])
    await renderWithSession(<TeamNow />, adapter)
    expect(await screen.findByRole('heading', { name: 'Team now' })).toBeInTheDocument()
    expect(await screen.findByText('Review')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: "Stop carol's timer" })).toBeNull()
    expect(screen.queryByRole('button', { name: "Discard carol's timer" })).toBeNull()
  })

  it('does not duplicate the dashboard on the tracker page', async () => {
    const { adapter } = setup(alice, [])
    await renderWithSession(<TrackerPage />, adapter)
    expect(await screen.findByRole('heading', { name: 'Tracker' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Team now' })).toBeNull()
  })

  it('explains a timed-out archive read and retries only the failed query', async () => {
    const { adapter } = setup(bob, [timer('carol', new Date(Date.now() - 60_000), 'Review')])
    const history = vi.spyOn(adapter, 'listStudyHistory').mockRejectedValueOnce(new StorageError('timeout'))
    const members = vi.spyOn(adapter, 'listMembers')
    const timers = vi.spyOn(adapter, 'listStudyTimers')
    await renderWithSession(<TeamNow />, adapter)

    expect(await screen.findByText(/GitHub took too long to respond/)).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'Team now' })).toHaveAttribute('aria-busy', 'false')
    expect(screen.queryByText('Loading study totals…')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('Review')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    expect(history).toHaveBeenCalledTimes(2)
    expect(members).toHaveBeenCalledTimes(1)
    expect(timers).toHaveBeenCalledTimes(1)
  })

  it('does not make an unrelated local entry patch confirm a stale timer revision', () => {
    const client = new QueryClient()
    const pending = timer('carol', new Date(), 'Unrelated local result')
    const entry = { ...pending, end: pending.start, createdAt: pending.start, updatedAt: pending.start }
    client.setQueryData(keys.entriesAll, { entries: [], timerRevision: 'idle-timers', timerEpoch: 0 })
    client.setQueryData(keys.studyTimerSnapshot, { timers: [], timerRevision: 'idle-timers', timerEpoch: 2 })
    patchEntries(client, (entries) => [...entries, entry])
    expect(client.getQueryData(keys.entriesAll)).toEqual({ entries: [entry], timerRevision: 'idle-timers', timerEpoch: 0 })
    client.clear()
  })
  it('does not reuse archive confirmation when an unobserved timer snapshot is evicted', async () => {
    const { adapter } = setup(alice, [])
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const idle = { timers: [], timerRevision: 'idle-timers' }
    const timers = vi.spyOn(adapter, 'listStudyTimers').mockResolvedValue(idle)
    const history = vi.spyOn(adapter, 'listStudyHistory').mockResolvedValue({ entries: [], timerRevision: idle.timerRevision })
    function StatisticsQueries() {
      useAllEntries()
      useTimers()
      return null
    }
    await renderWithSession(<StatisticsQueries />, adapter, client)
    await waitFor(() => {
      expect(client.getQueryData(keys.entriesAll)).toMatchObject({ timerEpoch: 0 })
      expect(client.getQueryData(keys.studyTimerSnapshot)).toMatchObject({ timerEpoch: 0 })
    })
    timers.mockResolvedValueOnce({ timers: [timer('carol', new Date(), 'Crossing a week')], timerRevision: 'active-timers' })
    await act(async () => { await client.refetchQueries({ queryKey: keys.timers, exact: true }) })
    expect(client.getQueryData(keys.studyTimerSnapshot)).toMatchObject({ timerEpoch: 1 })
    client.removeQueries({ queryKey: keys.studyTimerSnapshot, exact: true, type: 'inactive' })
    expect(client.getQueryData(keys.studyTimerSnapshot)).toBeUndefined()
    let confirmHistory: () => void = () => { throw new Error('Fresh history was not requested') }
    history.mockImplementationOnce(() => new Promise((resolve) => {
      confirmHistory = () => resolve({ entries: [], timerRevision: idle.timerRevision })
    }))
    await act(async () => { await client.refetchQueries({ queryKey: keys.timers, exact: true }) })
    expect(client.getQueryData(keys.studyTimerSnapshot)).toMatchObject({ timerRevision: idle.timerRevision, timerEpoch: 2 })
    expect(client.getQueryData(keys.entriesAll)).toMatchObject({ timerRevision: idle.timerRevision, timerEpoch: 0 })
    expect(history).toHaveBeenCalledTimes(2)
    expect(history).toHaveBeenLastCalledWith(true)
    await act(async () => { confirmHistory() })
    await waitFor(() => expect(client.getQueryData(keys.entriesAll)).toMatchObject({ timerEpoch: 2 }))
  })

  it('explains a paused offline load and resumes when the connection returns', async () => {
    const { adapter } = setup(alice, [])
    onlineManager.setOnline(false)
    try {
      await renderWithSession(<TeamNow />, adapter)
      expect(await screen.findByText(/You are offline/)).toBeInTheDocument()
      expect(screen.getByRole('table', { name: 'Team now' })).toHaveAttribute('aria-busy', 'false')
    } finally {
      act(() => onlineManager.setOnline(true))
    }
    expect(await screen.findByRole('button', { name: 'Project breakdown for alice' })).toBeInTheDocument()
    expect(screen.queryByText(/You are offline/)).not.toBeInTheDocument()
  })

  it('lists the whole team in duration order, with no live filters', async () => {
    const { adapter } = setup(alice, [
      timer('bob', new Date(Date.now() - 10 * 60_000), 'Short task'),
      timer('carol', new Date(Date.now() - 60 * 60_000), 'Long task'),
    ])
    await renderWithSession(<TeamNow />, adapter)
    await screen.findByText('Long task')
    const logins = [...document.querySelectorAll('.team-login')].map((n) => n.textContent)
    expect(logins).toEqual(['carol', 'bob', 'alice'])
    expect(screen.getByText('2 tracking')).toBeTruthy()
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByLabelText('From')).toBeNull()
    expect(screen.queryByLabelText('To')).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.getAllByRole('button', { name: /Project breakdown for/ })).toHaveLength(3)
  })

  it('scales the bars, keeps live activity on Yesterday, and remembers the period after remount', async () => {
    const now = new Date(Date.now())
    const timerToday = timer('carol', new Date(now.getTime() - 15_000), 'Working right now')
    const { adapter } = setup(alice, [timerToday])
    const { unmount } = await renderWithSession(<TeamNow />, adapter)
    const ranking = () => [...document.querySelectorAll('.team-rank')].map((element) => element.textContent)
    try {
      const active = await screen.findByText('Working right now')
      expect(active.closest('tr')).toHaveTextContent('#1')
      const bars = screen.getAllByRole('button', { name: /Project breakdown for/ })
      expect(bars[0]?.querySelector('.team-project-segment')).toHaveStyle({ width: '100%' })
      expect(bars[1]?.querySelector('.team-project-segment')).toBeNull()
      expect(ranking()).toEqual(['Rank #1', 'Rank #2', 'Rank #3'])
      fireEvent.click(screen.getByRole('button', { name: /^Range: Today/ }))
      fireEvent.click(screen.getByRole('button', { name: 'Yesterday' }))
      expect(screen.getByText('Working right now')).toBeVisible()
      expect(screen.getByText('1 tracking')).toBeVisible()
      if (new Date(timerToday.start).getDate() === now.getDate()) {
        expect(screen.getByText('Team total for this period: 0:00')).toBeVisible()
      }
      unmount()
      await renderWithSession(<TeamNow />, adapter)
      expect(screen.getByRole('button', { name: /^Range: Yesterday/ })).toBeVisible()
    } finally {
      localStorage.removeItem('workaddict.dashboard-period:["demo","alice"]')
    }
  })

  it('stops a member timer at the chosen end and attributes the entry', async () => {
    const start = new Date(Date.now() - 42 * 60_000)
    const { adapter } = setup(alice, [timer('bob', start, 'Review PR')])
    await renderWithSession(<TeamNow />, adapter)
    fireEvent.click(await screen.findByRole('button', { name: "Stop bob's timer" }))
    const dialog = screen.getByRole('dialog')
    const setEnd = (d: Date) => {
      fireEvent.change(within(dialog).getByLabelText('Date'), {
        target: { value: format(d, 'yyyy-MM-dd') },
      })
      fireEvent.change(within(dialog).getByLabelText('End'), {
        target: { value: format(d, 'HH:mm') },
      })
    }

    setEnd(new Date(start.getTime() - 60 * 60_000))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Stop' }))
    expect(within(dialog).getByRole('alert').textContent).toMatch(/after the start/)

    setEnd(new Date(start.getTime() + 30 * 60_000))
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Stop' }))
    })
    await waitFor(async () => expect(await adapter.listAllEntries()).toHaveLength(1))
    const [entry] = await adapter.listAllEntries()
    expect(entry).toMatchObject({ login: 'bob', description: 'Review PR', stoppedBy: 'alice' })
    expect(await adapter.listTimers()).toEqual([])
  })

  it('suggests start + 8h for a timer forgotten since yesterday', async () => {
    const start = setHours(addDays(startOfDay(new Date()), -1), 9)
    const { adapter } = setup(alice, [timer('carol', start, 'Support')])
    await renderWithSession(<TeamNow />, adapter)
    expect(await screen.findByText('Running for a long time')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: "Stop carol's timer" }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/Was it forgotten/)).toBeTruthy()
    expect((within(dialog).getByLabelText('Date') as HTMLInputElement).value).toBe(
      format(start, 'yyyy-MM-dd'),
    )
    expect((within(dialog).getByLabelText('End') as HTMLInputElement).value).toBe('17:00')
  })
})

it('edits the current user’s description without replacing or stopping the timer', async () => {
  const active = timer('bob', new Date(Date.now() - 60_000), 'Review')
  const { adapter } = setup(bob, [active])
  await renderWithSession(<TeamNow />, adapter)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit description' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Edit description' }), { target: { value: 'Review exercise 4' } })
  fireEvent.blur(screen.getByRole('textbox', { name: 'Edit description' }))
  await waitFor(async () => expect(await adapter.listTimers()).toEqual([{ ...active, description: 'Review exercise 4' }]))
  expect(await adapter.listAllEntries()).toEqual([])
})

it('turns the signed-in exam label over at workspace midnight with a different device zone and study period', async () => {
  const { adapter } = setup(alice, [])
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-03-28T21:59:59Z'))
  const next = vi.fn(async (today: string) => ({
    today,
    members: { alice: { date: today, subjects: [today === '2027-03-28' ? 'Physics' : 'Chemistry'] } },
  }))
  const key = dashboardPeriodKey({ mode: 'demo' }, 'alice')
  localStorage.setItem(key, JSON.stringify({ preset: 'thisWeek' }))
  setDeviceZone('America/Los_Angeles')
  const list = vi.fn(async () => [])
  try {
    vi.spyOn(adapter, 'getWorkspace').mockResolvedValue({ projects: [], tags: [], timeZone: 'Europe/Brussels' })
    const view = await renderWithSession(<TeamNow showPageHeader />,
      Object.assign(adapter, { exams: { next, list, change: vi.fn() } }))
    expect((await screen.findByText('Physics')).closest('.next-exam')).toHaveTextContent('Today')
    expect(next).toHaveBeenLastCalledWith('2027-03-28')
    clock.mockReturnValue(Date.parse('2027-03-28T22:00:00Z'))
    expect(await screen.findByText('Chemistry', {}, { timeout: 3500 })).toBeVisible()
    expect(next).toHaveBeenLastCalledWith('2027-03-29')
    expect(list).not.toHaveBeenCalled()
    view.unmount()
  } finally {
    setDeviceZone(null)
    clock.mockRestore()
    localStorage.removeItem(key)
  }
})

describe('entry list filter', () => {
  afterEach(() => localStorage.clear())

  it('remembers "Everyone" after a reload', async () => {
    const { adapter } = setup(alice, [])
    const first = await renderWithSession(<TrackerPage />, adapter)
    fireEvent.click(await screen.findByRole('button', { name: 'Everyone' }))
    first.unmount()

    await renderWithSession(<TrackerPage />, adapter)
    expect(await screen.findByRole('button', { name: 'Everyone' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })
})
