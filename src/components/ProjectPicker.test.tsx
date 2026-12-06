import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { AssignedProjectPicker } from '../features/tracker/EntryFields'
import { createMemoryAdapter, MemoryFileStore, StorageError } from '../storage'
import { renderWithSession } from '../test/renderWithSession'

const alice = { login: 'alice', avatarUrl: null }
const bob = { login: 'bob', avatarUrl: null }

function fixture() {
  const project = (id: string, name: string, archived = false) => ({ id, name, color: '#67aabb', archived })
  const store = new MemoryFileStore({
    'workspace.json': {
      projects: [project('z', 'Zebra'), project('a', 'Algebra'), project('b', 'Biology'),
        project('archived', 'Old subject', true), project('exclusive', 'Exclusive')],
      tags: [],
      study: { sharedProjectIds: ['a', 'b', 'z', 'archived'], direct: [],
        groups: [{ id: 'group', name: 'Group', members: ['bob'], projectIds: ['exclusive'] }] },
    },
    'roles.json': { roles: { alice: 'leader' } },
    'preferences/alice.json': { favoriteProjectIds: ['archived', 'exclusive'] },
    'preferences/bob.json': { favoriteProjectIds: ['exclusive'] },
  })
  const options = { store, collaborators: [alice, bob] }
  return { store, adapter: createMemoryAdapter(alice, options), signInAgain: () => createMemoryAdapter(alice, options) }
}

async function openPicker() {
  fireEvent.click(await screen.findByRole('button', { name: 'Project' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Project' }))
  const star = await dialog.findByRole('button', { name: 'Favorite: Zebra' })
  await waitFor(() => expect(star).toBeEnabled())
  return dialog
}

function names() {
  return [...document.querySelectorAll('[data-project-option]')].map((choice) => choice.textContent)
}

it('toggles stars without selecting or closing, sorts both sections, and preserves search and sign-in state', async () => {
  const { adapter, signInAgain } = fixture()
  const choose = vi.fn()
  const picker = <AssignedProjectPicker value={{ projectId: null }} onChange={choose} />
  const { unmount } = await renderWithSession(picker, adapter)
  const dialog = await openPicker()
  expect(dialog.queryByText('Favorites')).toBeNull()
  expect(names().slice(1)).toEqual(['Algebra', 'Biology', 'Zebra'])
  const zebra = dialog.getByRole('button', { name: 'Favorite: Zebra' })
  zebra.focus()
  fireEvent.click(zebra)
  await waitFor(() => expect(zebra).toHaveAttribute('aria-pressed', 'true'))
  expect(zebra).toHaveFocus()
  fireEvent.click(dialog.getByRole('button', { name: 'Favorite: Algebra' }))
  await waitFor(() => expect(names().slice(1)).toEqual(['Algebra', 'Zebra', 'Biology']))
  expect(dialog.getByText('Favorites')).toBeVisible()
  expect(choose).not.toHaveBeenCalled()
  const search = dialog.getByRole('textbox', { name: /^Search/ })
  fireEvent.change(search, { target: { value: 'bra' } })
  expect(names().slice(1)).toEqual(['Algebra', 'Zebra'])
  expect(dialog.queryByText('Other projects')).toBeNull()
  fireEvent.click(zebra)
  await waitFor(async () => expect(await adapter.getProjectFavorites()).not.toContain('z'))
  expect(search).toHaveValue('bra')
  unmount()
  await renderWithSession(picker, signInAgain())
  const reloaded = await openPicker()
  expect(reloaded.getByRole('button', { name: 'Favorite: Algebra' })).toHaveAttribute('aria-pressed', 'true')
  expect(reloaded.getByRole('button', { name: 'Favorite: Zebra' })).toHaveAttribute('aria-pressed', 'false')
})

it('keeps an inaccessible historical label and never lets a leader star a project on behalf of someone else', async () => {
  const { adapter, store } = fixture()
  await renderWithSession(<AssignedProjectPicker value={{ projectId: 'exclusive' }} logins={['bob']} onChange={vi.fn()} />, adapter)
  const trigger = await screen.findByRole('button', { name: 'Project' })
  await waitFor(() => expect(trigger).toHaveTextContent('Exclusive'))
  const dialog = await openPicker()
  expect(dialog.getByRole('button', { name: 'Exclusive' })).toBeVisible()
  expect(dialog.queryByRole('button', { name: 'Favorite: Exclusive' })).toBeNull()
  expect(dialog.queryByRole('button', { name: 'Old subject' })).toBeNull()
  fireEvent.click(dialog.getByRole('button', { name: 'Favorite: Zebra' }))
  await waitFor(async () => expect(await adapter.getProjectFavorites()).toContain('z'))
  expect(store.dump()['preferences/bob.json']).toEqual({ favoriteProjectIds: ['exclusive'] })
})

it('rolls back a failed optimistic save, keeps the picker open, and allows a retry', async () => {
  const { adapter } = fixture()
  const save = vi.spyOn(adapter, 'setProjectFavorite')
  let reject!: (error: Error) => void
  save.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
  await renderWithSession(<AssignedProjectPicker value={{ projectId: 'archived' }} onChange={vi.fn()} />, adapter)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Project' })).toHaveTextContent('Old subject'))
  const dialog = await openPicker()
  const star = dialog.getByRole('button', { name: 'Favorite: Zebra' })
  fireEvent.click(star)
  await waitFor(() => expect(star).toHaveAttribute('aria-pressed', 'true'))
  reject(new StorageError('offline'))
  await waitFor(() => expect(star).toHaveAttribute('aria-pressed', 'false'))
  expect(screen.getByText(/could not save.*offline/i)).toBeVisible()
  fireEvent.click(star)
  await waitFor(async () => expect(await adapter.getProjectFavorites()).toContain('z'))
})
