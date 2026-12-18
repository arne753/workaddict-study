import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Member, TimeEntry } from '../../domain/types'
import '../../i18n'
import { createMemoryAdapter, MemoryFileStore } from '../../storage'
import { renderWithSession } from '../../test/renderWithSession'
import { setTeamZone } from '../../timeZone'
import { keys } from '../data/hooks'
import { TrackerPage } from './TrackerPage'

const alice = { login: 'alice', avatarUrl: null } // owner → team leader
const bob = { login: 'bob', avatarUrl: null }
const carol = { login: 'carol', avatarUrl: null } // editor

function entry(login: string, description: string): TimeEntry {
  const start = new Date(Date.now() - 2 * 3600_000)
  return {
    id: `e-${login}`,
    login,
    start: start.toISOString(),
    end: new Date(start.getTime() + 3600_000).toISOString(),
    description,
    projectId: null,
    tagIds: [],
    createdAt: start.toISOString(),
    updatedAt: start.toISOString(),
  }
}

function setup(me: Member) {
  const files: Record<string, unknown> = { 'roles.json': { roles: { carol: 'editor' } } }
  for (const e of [entry('alice', 'Planning'), entry('bob', 'Bugfix'), entry('carol', 'Review')]) {
    files[`entries/${e.login}/${e.start.slice(0, 7)}.json`] = [e]
  }
  return createMemoryAdapter(me, {
    store: new MemoryFileStore(files),
    collaborators: [alice, bob, carol],
    admins: ['alice'],
  })
}

afterEach(() => {
  vi.useRealTimers()
  setTeamZone(null)
})

it('keeps a group expanded through a refresh and immediately updates it on individual edit and deletion', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-09-21T16:30:00Z'))
  setTeamZone('UTC')
  const day = new Date().toISOString().slice(0, 10)
  const entries: TimeEntry[] = [10, 11, 12].map((minute, index) => ({
    ...entry(alice.login, 'Revision'), id: `session-${index}`,
    start: `${day}T0${index}:00:00Z`, end: `${day}T0${index}:${minute}:00Z`,
  }))
  const adapter = createMemoryAdapter(alice, { store: new MemoryFileStore({
    'workspace.json': { timeZone: 'UTC', projects: [], tags: [] },
    [`entries/alice/${day.slice(0, 7)}.json`]: entries,
  }), admins: ['alice'] })
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await renderWithSession(<TrackerPage />, adapter, cache)
  const toggle = await screen.findByRole('button', { name: /Revision.*3 sessions.*0:33/ })
  const childRows = document.getElementById(toggle.getAttribute('aria-controls')!)!
  fireEvent.click(toggle)
  await act(async () => { await cache.invalidateQueries({ queryKey: keys.entries }) })
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(within(childRows).getAllByRole('button', { name: 'Continue' })).toHaveLength(3)
  fireEvent.click(within(childRows).getAllByRole('button', { name: 'Edit' })[0]!)
  const editor = await screen.findByRole('dialog')
  fireEvent.change(within(editor).getByRole('textbox', { name: 'Description' }), { target: { value: 'Separate revision' } })
  fireEvent.click(within(editor).getByRole('button', { name: 'Save' }))
  expect(await screen.findByRole('button', { name: /Revision.*2 sessions.*0:21/ })).toBe(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  fireEvent.click(within(childRows).getAllByRole('button', { name: 'Delete' })[0]!)
  const confirm = await screen.findByRole('dialog', { name: 'Delete' })
  fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(toggle).not.toBeInTheDocument())
  await waitFor(async () => expect((await adapter.listAllEntries()).map(({ id, description }) => [id, description]).sort()).toEqual([
    ['session-0', 'Revision'], ['session-2', 'Separate revision'],
  ]))
  expect(screen.getByText('Total: 0:22')).toBeInTheDocument()
})

describe('member filter', () => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )

  it('lets a team leader show only one member’s entries', async () => {
    await renderWithSession(<TrackerPage />, setup(alice))
    const picker = await screen.findByRole('button', { name: 'Show one member' })
    const descriptions = () => [...document.querySelectorAll('.entry-desc')].map((node) => node.textContent)
    await waitFor(() => expect(descriptions()).toContain('Planning'))

    fireEvent.click(picker)
    fireEvent.click(await within(screen.getByRole('listbox')).findByRole('option', { name: 'bob' }))
    await waitFor(() => expect(descriptions()).toEqual(['Bugfix']))
    expect(screen.getByRole('button', { name: 'Me' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: 'Show one member: bob' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Everyone' }))
    await waitFor(() => expect(descriptions()).toEqual(expect.arrayContaining(['Review', 'Planning'])))
    expect(screen.getByRole('button', { name: 'Show one member' })).toBeTruthy()
  })

  it('offers the other members but not the viewer', async () => {
    await renderWithSession(<TrackerPage />, setup(alice))
    fireEvent.click(await screen.findByRole('button', { name: 'Show one member' }))
    await screen.findByRole('option', { name: 'carol' })
    const options = within(screen.getByRole('listbox')).getAllByRole('option')
    expect(options.map((o) => o.querySelector('.segment-name')?.textContent)).toEqual([
      'bob',
      'carol',
    ])
  })

  it('lets editors and workers filter the entry list by member', async () => {
    for (const me of [carol, bob]) {
      const { unmount } = await renderWithSession(<TrackerPage />, setup(me))
      fireEvent.click(await screen.findByRole('button', { name: 'Show one member' }))
      fireEvent.click(await within(screen.getByRole('listbox')).findByRole('option', { name: 'alice' }))
      await waitFor(() => expect([...document.querySelectorAll('.entry-desc')].map((node) => node.textContent)).toEqual(['Planning']))
      unmount()
    }
  })
})
