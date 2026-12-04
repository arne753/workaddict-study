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
import { calendarDays } from './calendar'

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
afterEach(() => setTeamZone(null))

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
    const blocks = await screen.findAllByRole('button', { name: /Overnight revision/ })
    expect(blocks).toHaveLength(2)
    fireEvent.click(blocks[1]!)
    const details = screen.getByRole('dialog', { name: 'Entry details' })
    expect(within(details).getByText('Math')).toBeInTheDocument()
    expect(within(details).getByText(/4:00/)).toBeInTheDocument()
    expect(within(details).queryByRole('button', { name: 'Edit entry' })).toBeNull()
  })
})
