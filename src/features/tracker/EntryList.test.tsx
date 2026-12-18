import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { TimeEntry } from '../../domain/types'
import '../../i18n'
import {
  createMemoryAdapter,
  MemoryFileStore,
  StorageError,
  type StorageAdapter,
} from '../../storage'
import { renderWithSession } from '../../test/renderWithSession'
import { setTeamZone } from '../../timeZone'
import { EntryList } from './EntryList'

const alice = { login: 'alice', avatarUrl: null }
const bob = { login: 'bob', avatarUrl: null }

function entry(login: string, extra?: Partial<TimeEntry>): TimeEntry {
  return {
    id: `${login}-1`,
    login,
    start: new Date(2026, 8, 21, 9, 0).toISOString(),
    end: new Date(2026, 8, 21, 10, 0).toISOString(),
    description: 'Standup',
    projectId: null,
    tagIds: [],
    createdAt: '',
    updatedAt: '',
    ...extra,
  }
}

async function setup(me: typeof alice, entries: TimeEntry[]) {
  const store = new MemoryFileStore()
  const adapter = createMemoryAdapter(me, { store, collaborators: [alice, bob], admins: ['alice'] })
  await adapter.init()
  // Seed through an owner adapter so any login can be written.
  const owner = createMemoryAdapter(alice, {
    store,
    collaborators: [alice, bob],
    admins: ['alice'],
  })
  for (const e of entries) await owner.saveEntry(e)
  await renderWithSession(<EntryList entries={entries} showMember />, adapter)
  return { adapter }
}

async function stored(adapter: StorageAdapter) {
  return (await adapter.listAllEntries())[0]!
}

it('groups exact descriptions and blank notes by project and workspace day in newest-first order', async () => {
  const project = { id: 'physics', name: 'Physics', color: '#123456', archived: false }
  const other = { ...project, id: 'chemistry', name: 'Chemistry' }
  const session = (id: string, start: string, end: string, extra?: Partial<TimeEntry>) =>
    entry(alice.login, { id, start: `2026-09-${start}:00Z`, end: `2026-09-${end}:00Z`, projectId: project.id, ...extra })
  const missing = session('missing', '22T05:00', '22T05:15', { projectId: null })
  Reflect.deleteProperty(missing, 'description')
  const entries = [
    session('different-day', '21T20:00', '21T21:00'),
    session('earlier', '21T22:10', '21T22:40'),
    session('later', '22T08:00', '22T08:45'),
    session('different-project', '22T07:00', '22T07:15', { projectId: other.id }),
    session('different-description', '22T06:00', '22T06:10', { description: 'standup' }),
    missing,
    session('empty', '22T04:00', '22T04:15', { projectId: null, description: '' }),
    session('spaces', '22T03:00', '22T03:15', { projectId: null, description: '  \t' }),
  ]
  const adapter = createMemoryAdapter(alice, { store: new MemoryFileStore({
    'workspace.json': { projects: [project, other], tags: [] },
  }) })
  setTeamZone('Europe/Brussels')
  try {
    const { container } = await renderWithSession(<EntryList entries={entries} showMember={false} />, adapter)
    const group = await screen.findByRole('button', { name: /Standup.*Physics.*2 sessions.*1:15/ })
    const empty = screen.getByRole('button', { name: /No project.*3 sessions.*0:45/ })
    expect(container.querySelector('.day-group > :nth-child(2)')).toContainElement(group)
    expect(container.querySelectorAll('.day-group')).toHaveLength(2)
    expect(container.querySelectorAll('.entry-group-toggle')).toHaveLength(2)
    expect(container.querySelectorAll('.entry')).toHaveLength(3)
    expect(group).toHaveAttribute('aria-expanded', 'false')
    expect(empty).not.toHaveTextContent('No description')
    fireEvent.click(group)
    const childRows = document.getElementById(group.getAttribute('aria-controls')!)!
    expect(childRows).toBeVisible()
    const rows = [...childRows.querySelectorAll('.entry')]
    expect(rows).toHaveLength(2)
    expect(within(rows[0] as HTMLElement).getByRole('button', { name: 'Edit duration' })).toHaveTextContent('0:45')
    expect(within(rows[1] as HTMLElement).getByRole('button', { name: 'Edit duration' })).toHaveTextContent('0:30')
  } finally {
    setTeamZone(null)
  }
})

describe('inline entry editing', () => {
  it('keeps hidden imported tag IDs, issue references and unknown fields when editing', async () => {
    const historical = { ...entry('bob', { tagIds: ['clockify-label'], issueRef: 'example/course#7' }), legacySource: 'clockify' }
    const { adapter } = await setup(bob, [historical])
    expect(screen.queryByRole('button', { name: /tags?|issue/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Description' }), { target: { value: 'Exercise review' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () => expect(await stored(adapter)).toMatchObject({
      tagIds: historical.tagIds, issueRef: historical.issueRef, legacySource: historical.legacySource, description: 'Exercise review',
    }))
  })
  it('saves a new description on Enter without opening a dialog', async () => {
    const { adapter } = await setup(bob, [entry('bob')])
    fireEvent.click(screen.getByRole('button', { name: 'Edit description' }))
    const input = screen.getByRole('textbox', { name: 'Edit description' })
    fireEvent.change(input, { target: { value: 'Review PR' } })
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' })
    })
    await waitFor(async () => expect((await stored(adapter)).description).toBe('Review PR'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('cancels with Escape and saves nothing', async () => {
    const { adapter } = await setup(bob, [entry('bob')])
    fireEvent.click(screen.getByRole('button', { name: 'Edit description' }))
    const input = screen.getByRole('textbox', { name: 'Edit description' })
    fireEvent.change(input, { target: { value: 'Changed' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    fireEvent.blur(input)
    expect(screen.getByRole('button', { name: 'Edit description' })).toHaveTextContent('Standup')
    expect((await stored(adapter)).description).toBe('Standup')
  })

  it('keeps edit mode with the typed value for an invalid duration', async () => {
    const { adapter } = await setup(bob, [entry('bob')])
    fireEvent.click(screen.getByRole('button', { name: 'Edit duration' }))
    const input = screen.getByRole('textbox', { name: 'Edit duration' })
    fireEvent.change(input, { target: { value: '25:00' } })
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' })
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(/at most 24 hours/)
    expect(screen.getByRole('textbox', { name: 'Edit duration' })).toHaveValue('25:00')
    expect((await stored(adapter)).end).toBe(entry('bob').end)
  })

  it('changes the end time by editing the duration', async () => {
    const { adapter } = await setup(bob, [entry('bob')])
    fireEvent.click(screen.getByRole('button', { name: 'Edit duration' }))
    const input = screen.getByRole('textbox', { name: 'Edit duration' })
    fireEvent.change(input, { target: { value: '2:15' } })
    await act(async () => {
      fireEvent.blur(input)
    })
    await waitFor(async () =>
      expect((await stored(adapter)).end).toBe(new Date(2026, 8, 21, 11, 15).toISOString()),
    )
  })

  it.each([
    ['08:00', '09:00', '1:10', '21', '09:10'],
    ['08:00', '09:00', '0:45', '21', '08:45'],
    ['14:30', '15:30', '2:00', '21', '16:30'],
    ['23:00', '23:30', '2:00', '22', '01:00'],
    ['08:00', '09:00', '1h 10m', '21', '09:10'],
    ['08:00', '09:00', '70m', '21', '09:10'],
  ])('keeps %s while editing %s to a duration of %s', async (start, end, duration, day, expected) => {
    const original = entry('bob', { start: `2035-09-21T${start}:00.000Z`, end: `2035-09-21T${end}:00.000Z` })
    const { adapter } = await setup(bob, [original])
    fireEvent.click(screen.getByRole('button', { name: 'Edit duration' }))
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Edit duration' })
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length])
    fireEvent.change(input, { target: { value: duration } })
    await act(async () => fireEvent.keyDown(input, { key: 'Enter' }))
    expect(await stored(adapter)).toMatchObject({ start: original.start, end: `2035-09-${day}T${expected}:00.000Z` })
  })

  it('does not validate partial text until confirmation and retains invalid text on blur', async () => {
    const original = entry('bob')
    const { adapter } = await setup(bob, [original])
    fireEvent.click(screen.getByRole('button', { name: 'Edit start time' }))
    const input = screen.getByRole('textbox', { name: 'Edit start time' })
    fireEvent.change(input, { target: { value: '08:' } })
    expect(input).toHaveValue('08:')
    expect(screen.queryByRole('alert')).toBeNull()
    await act(async () => fireEvent.blur(input))
    expect(screen.getByRole('alert')).toHaveTextContent('valid date and start time')
    expect(input).toHaveValue('08:')
    expect((await stored(adapter)).start).toBe(original.start)
    fireEvent.change(input, { target: { value: '0830' } })
    await act(async () => fireEvent.keyDown(input, { key: 'Enter' }))
    expect((await stored(adapter)).start).toBe('2026-09-21T08:30:00.000Z')
  })

  it('opens the next editor with the committed values after a slow blur save', async () => {
    const { adapter } = await setup(bob, [entry('bob')])
    const save = adapter.saveEntry.bind(adapter)
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    vi.spyOn(adapter, 'saveEntry').mockImplementationOnce(async (...args) => {
      await gate
      return save(...args)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Edit start time' }))
    const start = screen.getByRole('textbox', { name: 'Edit start time' })
    fireEvent.change(start, { target: { value: '0800' } })
    fireEvent.blur(start)
    fireEvent.click(screen.getByRole('button', { name: 'Edit duration' }))
    expect(start).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByRole('textbox', { name: 'Edit duration' })).toBeNull()
    await act(async () => release())
    const duration = await screen.findByRole('textbox', { name: 'Edit duration' })
    expect(duration).toHaveValue('2:00')
    fireEvent.change(duration, { target: { value: '70m' } })
    await act(async () => fireEvent.keyDown(duration, { key: 'Enter' }))
    expect(await stored(adapter)).toMatchObject({ start: '2026-09-21T08:00:00.000Z', end: '2026-09-21T09:10:00.000Z' })
  })

  it("shows another member's entry as plain text to a worker", async () => {
    await setup(bob, [entry('alice')])
    expect(screen.getByText('Standup')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit description' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit duration' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit start time' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
  })

  it("lets an owner edit another member's entry inline", async () => {
    const { adapter } = await setup(alice, [entry('bob')])
    fireEvent.click(await screen.findByRole('button', { name: 'Edit description' }))
    const input = screen.getByRole('textbox', { name: 'Edit description' })
    fireEvent.change(input, { target: { value: 'Fixed' } })
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' })
    })
    await waitFor(async () =>
      expect(await stored(adapter)).toMatchObject({ login: 'bob', description: 'Fixed' }),
    )
  })
})

describe('edit dialog', () => {
  const openDialog = () => fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
  const description = () => screen.getByRole('textbox', { name: 'Description' })

  it('closes after a valid save is stored', async () => {
    const { adapter } = await setup(bob, [entry('bob')])
    openDialog()
    fireEvent.change(description(), { target: { value: 'Planning' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await stored(adapter)).description).toBe('Planning')
  })

  it('stays open with an error for invalid values', async () => {
    await setup(bob, [entry('bob')])
    openDialog()
    fireEvent.change(screen.getByLabelText('End'), { target: { value: 'nope' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('keeps the dialog and draft open without reporting success when the save fails', async () => {
    const { adapter } = await setup(bob, [entry('bob')])
    vi.spyOn(adapter, 'saveEntry').mockRejectedValue(new StorageError('offline'))
    openDialog()
    fireEvent.change(description(), { target: { value: 'Planning' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Could not save — you are offline.')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(description()).toHaveValue('Planning')
    expect((await stored(adapter)).description).toBe('Standup')
  })

  it('edits a future duration without moving a precise start and previews the next-day end', async () => {
    const original = entry('bob', { start: '2035-09-21T23:00:42.000Z', end: '2035-09-21T23:30:00.000Z' })
    const { adapter } = await setup(bob, [original])
    openDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Enter duration instead' }))
    const duration = screen.getByLabelText('Duration')
    fireEvent.change(duration, { target: { value: '2h' } })
    fireEvent.blur(duration)
    expect(duration).toHaveValue('2:00')
    expect(screen.getByText(/End: 01:00 · ends the next day/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Enter end time instead' }))
    expect(screen.getByLabelText('End')).toHaveValue('01:00')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await stored(adapter)).toMatchObject({ start: original.start, end: '2035-09-22T01:00:42.000Z' })
  })
})

describe('inline date editing', () => {
  it('moves the entry to another day without a dialog, keeping its times', async () => {
    const { adapter } = await setup(bob, [entry('bob')])
    fireEvent.click(screen.getByRole('button', { name: 'Edit date' }))
    const input = screen.getByLabelText('Edit date')
    fireEvent.change(input, { target: { value: '2026-09-18' } })
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' })
    })
    await waitFor(async () =>
      expect((await stored(adapter)).start).toBe(new Date(2026, 8, 18, 9, 0).toISOString()),
    )
    expect((await stored(adapter)).end).toBe(new Date(2026, 8, 18, 10, 0).toISOString())
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('moves the entry into the file of the new month', async () => {
    const start = new Date(2026, 9, 1, 9, 0)
    const { adapter } = await setup(bob, [
      entry('bob', { start: start.toISOString(), end: new Date(2026, 9, 1, 10, 0).toISOString() }),
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Edit date' }))
    const input = screen.getByLabelText('Edit date')
    fireEvent.change(input, { target: { value: '2026-09-30' } })
    await act(async () => {
      fireEvent.blur(input)
    })
    await waitFor(async () => {
      const sept = await adapter.listEntries({
        from: new Date(2026, 8, 1),
        to: new Date(2026, 8, 30, 23),
      })
      expect(sept.map((e) => e.id)).toEqual(['bob-1'])
    })
    const oct = await adapter.listEntries({
      from: new Date(2026, 9, 1),
      to: new Date(2026, 9, 31, 23),
    })
    expect(oct).toEqual([])
  })

  it("offers no date control on another member's entry to a worker", async () => {
    await setup(bob, [entry('alice')])
    expect(screen.queryByRole('button', { name: 'Edit date' })).toBeNull()
  })
})

describe('entries added by another member', () => {
  it('marks entries added for their owner by someone else', async () => {
    await setup(bob, [
      entry('bob', { id: 'added', description: 'Client call', addedBy: 'alice' }),
      entry('bob', { id: 'own', description: 'Standup' }),
    ])
    expect(screen.getAllByText('added by alice')).toHaveLength(1)
  })
})
