import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { rangeFromDateKeys, withActiveEntries } from '../../domain/intervals'
import type { TimeEntry } from '../../domain/types'
import { EMPTY_WORKSPACE } from '../../domain/types'
import { createMemoryAdapter, MemoryFileStore } from '../../storage'
import { renderWithSession } from '../../test/renderWithSession'
import { setTeamZone } from '../../timeZone'
import { summarize, timeBuckets } from '../stats/stats'
import CalendarPage from './CalendarPage'
import { calendarDays, dayTimeline } from './calendar'

const session: TimeEntry = {
  id: 'overnight',
  login: 'alice',
  description: 'Overnight revision',
  projectId: 'math',
  tagIds: [],
  start: '2026-03-28T22:30:00Z',
  end: '2026-03-29T02:30:00Z',
  createdAt: '2026-03-28T22:30:00Z',
  updatedAt: '2026-03-29T02:30:00Z',
}
const HOUR_MS = 3_600_000
afterEach(() => {
  setTeamZone(null)
  localStorage.removeItem('workaddict.prefs.calendarShowText')
})

describe('study periods across midnight and daylight saving', () => {
  it('splits a cross-midnight session at local midnight without losing or doubling time', () => {
    setTeamZone('Europe/Brussels')
    const days = calendarDays(new Date('2026-03-29T12:00:00Z'), 'week', [session])
    const durations = days.flatMap(({ blocks }) => blocks.map((block) => block.end - block.start))
    expect(durations).toEqual([0.5 * HOUR_MS, 3.5 * HOUR_MS])
    const range = rangeFromDateKeys('2026-03-28', '2026-03-29')!
    expect(
      timeBuckets([session], range, EMPTY_WORKSPACE, 'day').map(({ totalMs }) => totalMs),
    ).toEqual(durations)
    expect(summarize([session])).toMatchObject({ trackedDays: 2, totalMs: 4 * HOUR_MS })
    expect(rangeFromDateKeys('2026-02-31', '2026-03-01')).toBeNull()
  })

  it('excludes a stale running copy of an already saved entry', () => {
    const { end, createdAt, updatedAt, ...timer } = session
    expect(withActiveEntries([session], [timer], Date.parse(end))).toEqual([
      { ...timer, end, createdAt, updatedAt },
    ])
  })

  it('uses the wall-clock start, elapsed height, and separate lanes only for overlaps', () => {
    const make = (id: string, start: string, end: string) => ({
      ...session,
      id,
      start: `2026-06-08T${start}:00Z`,
      end: `2026-06-08T${end}:00Z`,
    })
    const days = calendarDays(
      new Date('2026-06-08T12:00:00Z'),
      'week',
      [
        make('long', '14:30', '16:00'),
        make('overlap', '15:00', '15:45'),
        make('after', '16:00', '17:00'),
      ],
      'UTC',
    )
    expect(days).toHaveLength(7)
    expect(days.map(({ totalMs }) => totalMs / HOUR_MS)).toEqual([3.25, 0, 0, 0, 0, 0, 0])
    expect(dayTimeline(days[0]!, 'UTC').blocks).toMatchObject([
      { minute: 870, minutes: 90, lane: 0, lanes: 2 },
      { minute: 900, minutes: 45, lane: 1, lanes: 2 },
      { minute: 960, minutes: 60, lane: 0, lanes: 1 },
    ])
  })

  it('leaves the spring gap empty and shows both instances of the repeated fall hour', () => {
    const zone = 'Europe/Brussels'
    const [spring] = calendarDays(new Date(session.end), 'day', [session], zone)
    expect(dayTimeline(spring!, zone)).toMatchObject({
      clockChange: true,
      blocks: [
        { minute: 0, minutes: 120 },
        { minute: 180, minutes: 90 },
      ],
    })
    const fallSession = { ...session, start: '2026-10-25T00:00:00Z', end: '2026-10-25T02:00:00Z' }
    const [fall] = calendarDays(new Date(fallSession.start), 'day', [fallSession], zone)
    expect(fall?.totalMs).toBe(2 * HOUR_MS)
    expect(dayTimeline(fall!, zone)).toMatchObject({
      clockChange: true,
      blocks: [
        { minute: 120, minutes: 60, lane: 0, lanes: 2 },
        { minute: 120, minutes: 60, lane: 1, lanes: 2 },
      ],
    })
  })

  it('handles a half-hour DST change at the exact transition', () => {
    const zone = 'Australia/Lord_Howe'
    const active = { ...session, start: '2026-10-03T15:15:00Z', end: '2026-10-03T15:45:00Z' }
    const [day] = calendarDays(new Date(active.start), 'day', [active], zone)
    expect(day?.totalMs).toBe(0.5 * HOUR_MS)
    expect(dayTimeline(day!, zone).blocks).toMatchObject([
      { minute: 105, minutes: 15 },
      { minute: 150, minutes: 15 },
    ])
  })

  it('shows historical blocks and opens read-only details for a worker', async () => {
    setTeamZone('Europe/Brussels')
    const adapter = createMemoryAdapter(
      { login: 'bob', avatarUrl: null },
      {
        store: new MemoryFileStore({
          'entries/alice/2026-03.json': [session],
          'workspace.json': {
            projects: [{ id: 'math', name: 'Math', color: '#123456', archived: false }],
            tags: [],
          },
        }),
      },
    )
    await renderWithSession(<CalendarPage />, adapter)
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-03-29' } })
    expect(screen.getByRole('combobox', { name: 'Member' })).toHaveValue('bob')
    expect(screen.queryByRole('button', { name: /Overnight revision/ })).not.toBeInTheDocument()
    fireEvent.change(await screen.findByRole('combobox', { name: 'Member' }), {
      target: { value: 'alice' },
    })
    const blocks = await screen.findAllByRole('button', { name: /Overnight revision/ })
    expect(blocks).toHaveLength(3)
    expect(blocks[0]).toHaveStyle({ top: '97.91666666666666%', height: '2.083333333333333%' })
    expect(
      within(screen.getByRole('region', { name: 'Sunday, March 29th, 2026' })).getAllByRole(
        'button',
      ),
    ).toHaveLength(2)
    fireEvent.click(blocks[1]!)
    const details = screen.getByRole('dialog', { name: 'Entry details' })
    expect(within(details).getByText('Math')).toBeInTheDocument()
    expect(within(details).getByText(/4:00/)).toBeInTheDocument()
    expect(within(details).queryByRole('button', { name: 'Edit time entry' })).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }))
    expect(screen.getByLabelText('Date')).toHaveValue('2026-04-05')
    expect(screen.queryByRole('button', { name: /Overnight revision/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }))
    expect(screen.getByLabelText('Date')).toHaveValue('2026-03-29')
    expect(screen.getAllByRole('button', { name: /Overnight revision/ })).toHaveLength(3)
  })

  it('remembers the description switch without removing project, duration or month labels', async () => {
    setTeamZone('Europe/Brussels')
    const adapter = createMemoryAdapter(
      { login: 'alice', avatarUrl: null },
      { store: new MemoryFileStore({ 'entries/alice/2026-03.json': [session] }) },
    )
    const renderCalendar = async () => {
      const result = await renderWithSession(<CalendarPage />, adapter)
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-03-29' } })
      return result
    }
    const blocks = () => screen.findAllByRole('button', { name: /Overnight revision/ })
    const expectHidden = async () => {
      for (const block of await blocks()) {
        expect(block).toHaveAttribute('data-hide-description')
        expect(block.querySelector('.calendar-session-meta')).toHaveTextContent(/No project.*\d:\d\d/)
        expect(block).toHaveAttribute('title', expect.stringContaining('Overnight revision'))
      }
    }
    const { unmount } = await renderCalendar()
    const toggle = screen.getByRole('switch', { name: 'Show descriptions' })
    expect(toggle).toBeChecked()
    expect((await blocks())[0]).not.toHaveAttribute('data-hide-description')
    fireEvent.click(toggle)
    expect(toggle).not.toBeChecked()
    await expectHidden()
    unmount()

    await renderCalendar()
    expect(screen.getByRole('switch', { name: 'Show descriptions' })).not.toBeChecked()
    await expectHidden()
    const view = screen.getByRole('combobox', { name: 'View' })
    fireEvent.change(view, { target: { value: 'month' } })
    expect(screen.queryByRole('switch', { name: 'Show descriptions' })).toBeNull()
    for (const block of await blocks()) expect(block).not.toHaveAttribute('data-hide-description')
    fireEvent.change(view, { target: { value: 'day' } })
    await expectHidden()
    fireEvent.click(screen.getByRole('switch', { name: 'Show descriptions' }))
    expect((await blocks())[0]).not.toHaveAttribute('data-hide-description')
  })

  it('shows a live timer without offering the completed-entry edit action', async () => {
    const timer = {
      id: 'ongoing',
      login: 'bob',
      description: 'Live study',
      projectId: null,
      tagIds: [],
      start: new Date(Date.now() - 10 * 60_000).toISOString(),
    }
    const adapter = createMemoryAdapter(
      { login: 'bob', avatarUrl: null },
      { store: new MemoryFileStore({ 'timers/bob.json': timer }) },
    )
    await renderWithSession(<CalendarPage />, adapter)
    const [block] = await screen.findAllByRole('button', { name: /Live study.*Running/ })
    fireEvent.click(block!)
    const details = screen.getByRole('dialog', { name: 'Entry details' })
    expect(within(details).getByText(/Running/)).toBeInTheDocument()
    expect(within(details).queryByRole('button', { name: 'Edit time entry' })).toBeNull()
    fireEvent.click(within(details).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
