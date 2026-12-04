import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createMemoryAdapter, MemoryFileStore } from '../../storage'
import { renderWithSession } from '../../test/renderWithSession'
import { GroupPickers } from '../tracker/EntryFields'
import WorkGroupsPage from './WorkGroupsPage'

it('saves several group members and shows each worker only their eligible projects', async () => {
  const alice = { login: 'alice', avatarUrl: null }
  const bob = { login: 'bob', avatarUrl: null }
  const carol = { login: 'carol', avatarUrl: null }
  const dave = { login: 'dave', avatarUrl: null }
  const store = new MemoryFileStore({
    'workspace.json': {
      projects: ['Calculus', 'Anatomy', 'Shared'].map((name) => ({
        id: name,
        name,
        color: '#123456',
        archived: false,
      })),
      tags: [],
      study: { groups: [], direct: [], sharedProjectIds: ['Shared'] },
    },
  })
  const config = { store, collaborators: [alice, bob, carol, dave], admins: ['alice'] }
  const manager = createMemoryAdapter(alice, config)
  const managed = await renderWithSession(<WorkGroupsPage />, manager)
  const panel = within(await screen.findByRole('region', { name: 'Study groups' }))
  fireEvent.change(await panel.findByLabelText('Group name'), { target: { value: 'Engineering' } })
  const memberPicker = panel.getByRole('button', { name: 'Members' })
  fireEvent.click(memberPicker)
  fireEvent.click(await screen.findByRole('checkbox', { name: 'bob' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'carol' }))
  const projectPicker = panel.getByRole('button', { name: 'Projects' })
  fireEvent.click(projectPicker)
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Calculus' }))
  fireEvent.click(panel.getByRole('button', { name: 'Save study group' }))
  await waitFor(async () =>
    expect((await manager.getWorkspace()).study?.groups).toMatchObject([
      { name: 'Engineering', members: ['bob', 'carol'], projectIds: ['Calculus'] },
    ]),
  )
  managed.unmount()
  const allowed = await renderWithSession(
    <GroupPickers value={{ projectId: null, tagIds: [] }} onChange={() => {}} />,
    createMemoryAdapter(bob, config),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Project' }))
  expect(await screen.findByRole('option', { name: 'Calculus' })).toBeInTheDocument()
  expect(screen.getByRole('option', { name: 'Shared' })).toBeInTheDocument()
  expect(screen.queryByRole('option', { name: 'Anatomy' })).toBeNull()
  allowed.unmount()
  await renderWithSession(
    <GroupPickers value={{ projectId: null, tagIds: [] }} onChange={() => {}} />,
    createMemoryAdapter(dave, config),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Project' }))
  expect(await screen.findByRole('option', { name: 'Shared' })).toBeInTheDocument()
  expect(screen.queryByRole('option', { name: 'Calculus' })).toBeNull()
})

it('moves multiple default-shared projects to a group in one workspace write', async () => {
  const alice = { login: 'alice', avatarUrl: null }
  const bob = { login: 'bob', avatarUrl: null }
  const store = new MemoryFileStore({
    'workspace.json': {
      projects: ['Calculus', 'Anatomy', 'Shared'].map((name) => ({
        id: name,
        name,
        color: '#123456',
        archived: false,
      })),
      tags: [],
    },
  })
  const manager = createMemoryAdapter(alice, { store, collaborators: [alice, bob], admins: ['alice'] })
  await renderWithSession(<WorkGroupsPage />, manager)
  const panel = within(await screen.findByRole('region', { name: 'Study groups' }))
  fireEvent.change(await panel.findByLabelText('Group name'), { target: { value: 'Science' } })
  fireEvent.click(panel.getByRole('button', { name: 'Members' }))
  fireEvent.click(await screen.findByRole('checkbox', { name: 'bob' }))
  fireEvent.click(panel.getByRole('button', { name: 'Projects' }))
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Calculus' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'Anatomy' }))
  const unshare = panel.getByRole('checkbox', { name: 'Remove 2 selected projects from Projects for everyone' })
  expect(unshare).not.toBeChecked()
  fireEvent.click(unshare)
  const write = vi.spyOn(store, 'write')
  fireEvent.click(panel.getByRole('button', { name: 'Save study group' }))
  await waitFor(async () => {
    expect(await manager.getWorkspace()).toMatchObject({
      projects: [{ id: 'Calculus' }, { id: 'Anatomy' }, { id: 'Shared' }],
      study: {
        sharedProjectIds: ['Shared'],
        groups: [{ name: 'Science', members: ['bob'], projectIds: ['Calculus', 'Anatomy'] }],
      },
    })
  })
  expect(write).toHaveBeenCalledTimes(1)
  expect(write.mock.calls[0]?.[0]).toBe('workspace.json')
})
