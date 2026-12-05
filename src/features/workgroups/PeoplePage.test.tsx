import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createMemoryAdapter, MemoryFileStore } from '../../storage'
import { renderWithSession } from '../../test/renderWithSession'
import PeoplePage from './PeoplePage'

const alice = { login: 'alice', avatarUrl: null }
const bob = { login: 'bob', avatarUrl: null }
const carol = { login: 'carol', avatarUrl: null }

function setup(viewer = alice) {
  const store = new MemoryFileStore({
    'roles.json': { roles: { bob: 'editor', carol: 'leader' } },
    'workspace.json': {
      projects: [],
      tags: [],
      study: {
        sharedProjectIds: [],
        direct: [],
        groups: [{ id: 'existing', name: 'Science', members: ['bob'], projectIds: [] }],
      },
    },
  })
  const adapter = createMemoryAdapter(viewer, {
    store,
    collaborators: [alice, bob, carol],
    admins: ['alice'],
  })
  return { adapter, store }
}

describe('People', () => {
  it('creates, renames and deletes groups; adds members in bulk and edits memberships individually', async () => {
    const { adapter, store } = setup(carol)
    await renderWithSession(<PeoplePage />, adapter)
    fireEvent.click(await screen.findByRole('button', { name: 'New study group' }))
    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: 'Engineering' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save study group' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select bob' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select carol' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add to group' }))
    let dialog = within(screen.getByRole('dialog'))
    const [{ id: engineering } = { id: '' }] = (await adapter.getWorkspace()).study!.groups.filter(
      (group) => group.name === 'Engineering',
    )
    fireEvent.change(dialog.getByRole('combobox', { name: 'Study group' }), {
      target: { value: engineering },
    })
    const write = vi.spyOn(store, 'write')
    fireEvent.click(dialog.getByRole('button', { name: 'Add to group' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(write.mock.calls.map(([path]) => path)).toEqual(['workspace.json'])
    expect((await adapter.getWorkspace()).study?.groups).toMatchObject([
      { members: ['bob'] },
      { members: ['bob', 'carol'] },
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Edit groups for bob' }))
    dialog = within(screen.getByRole('dialog'))
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Engineering' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Rename Engineering' }))
    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: 'Design' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save study group' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await adapter.getWorkspace()).study?.groups).toMatchObject([
      { members: ['bob'] },
      { name: 'Design', members: ['carol'] },
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Delete Design' }))
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete study group' }),
    )
    await waitFor(async () =>
      expect((await adapter.getWorkspace()).study?.groups.map(({ name }) => name)).toEqual([
        'Science',
      ]),
    )
  })

  it('offers only Worker and Leader and requires confirmation from a repository admin', async () => {
    const { adapter, store } = setup()
    await renderWithSession(<PeoplePage />, adapter)
    const select = await screen.findByRole('combobox', { name: 'Role of bob' })
    expect(select).toHaveValue('worker')
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Worker', 'Team Leader'])
    expect(screen.queryByRole('combobox', { name: 'Role of alice' })).toBeNull()
    fireEvent.change(select, { target: { value: 'leader' } })
    expect(store.dump()['roles.json']).toEqual({ roles: { bob: 'editor', carol: 'leader' } })
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(store.dump()['roles.json']).toEqual({ roles: { bob: 'leader', carol: 'leader' } }),
    )
  })

  it('allows a legacy Editor to view the roster without granting any management access', async () => {
    const { adapter, store } = setup(bob)
    await renderWithSession(<PeoplePage />, adapter)
    expect(await screen.findByRole('rowheader', { name: 'alice' })).toBeInTheDocument()
    expect(screen.getByText('Worker')).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'New study group' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit groups for bob' })).toBeNull()
    await expect(
      adapter.updateWorkspace((workspace) => workspace, 'blocked'),
    ).rejects.toMatchObject({ kind: 'forbiddenRole' })
    expect(store.dump()['roles.json']).toMatchObject({ roles: { bob: 'editor' } })
  })

  it('does not let even a non-admin Team Leader change roles', async () => {
    const { adapter } = setup(carol)
    await renderWithSession(<PeoplePage />, adapter)
    expect(await screen.findByRole('button', { name: 'New study group' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Role of bob' })).toBeNull()
    await expect(adapter.setRole('bob', 'leader')).rejects.toMatchObject({ kind: 'forbiddenRole' })
  })
})
