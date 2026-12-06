import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createMemoryAdapter, MemoryFileStore } from '../../storage'
import { renderWithSession } from '../../test/renderWithSession'
import { AssignedProjectPicker } from '../tracker/EntryFields'
import ProjectsPage from './ProjectsPage'

const alice = { login: 'alice', avatarUrl: null }
const bob = { login: 'bob', avatarUrl: null }
const carol = { login: 'carol', avatarUrl: null }
const entry = {
  id: 'past',
  login: 'carol',
  projectId: 'Dynamics',
  tagIds: ['legacy'],
  start: '2026-03-02T09:00:00Z',
  end: '2026-03-02T11:00:00Z',
  description: 'Imported history',
  createdAt: '',
  updatedAt: '',
}
const tags = [{ id: 'legacy', name: 'Legacy tag', archived: false }]

function setup() {
  const store = new MemoryFileStore({
    'workspace.json': {
      projects: ['Dynamics', 'Calculus', 'Anatomy', 'Shared'].map((name) => ({
        id: name,
        name,
        color: '#123456',
        archived: false,
        ...(name === 'Dynamics'
          ? { repos: ['demo/dynamics'], board: 'users/demo/projects/1', legacyProject: true }
          : {}),
      })),
      tags,
      unknown: { retained: true },
      study: {
        groups: [
          { id: 'eng', name: 'Engineering', members: ['bob'], projectIds: [] },
          { id: 'phys', name: 'Physiotherapy', members: ['carol'], projectIds: ['Anatomy'] },
        ],
        direct: [{ login: 'carol', projectIds: ['Dynamics'] }],
        sharedProjectIds: ['Shared', 'Dynamics', 'Calculus'],
      },
    },
    'entries/carol/2026-03.json': [entry],
  })
  const config = { store, collaborators: [alice, bob, carol], admins: ['alice'] }
  return {
    store,
    manager: createMemoryAdapter(alice, config),
    bob: createMemoryAdapter(bob, config),
    carol: createMemoryAdapter(carol, config),
  }
}

describe('Projects', () => {
  it('moves multiple shared projects to group-only access with one write and no history reads or changes', async () => {
    const { manager, store, bob: engineering, carol: physiology } = setup()
    const read = vi.spyOn(store, 'read')
    const page = await renderWithSession(<ProjectsPage />, manager)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Dynamics' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Calculus' }))
    fireEvent.click(screen.getByRole('button', { name: 'Assign access (2)' }))
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.click(dialog.getByRole('radio', { name: 'Selected study groups only' }))
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Engineering' }))
    const write = vi.spyOn(store, 'write')
    fireEvent.click(dialog.getByRole('button', { name: 'Save assignments' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(write.mock.calls.map(([path]) => path)).toEqual(['workspace.json'])
    expect(read.mock.calls.some(([path]) => path.startsWith('entries/'))).toBe(false)
    expect(store.dump()['workspace.json']).toMatchObject({
      unknown: { retained: true },
      tags,
      study: {
        sharedProjectIds: ['Shared'],
        groups: [
          { id: 'eng', projectIds: ['Calculus', 'Dynamics'] },
          { id: 'phys', projectIds: ['Anatomy'] },
        ],
        direct: [{ login: 'carol', projectIds: [] }],
      },
    })
    expect(await engineering.listAllEntries()).toEqual([entry])
    await expect(
      physiology.startTimer({ description: '', projectId: 'Dynamics', tagIds: [] }),
    ).rejects.toMatchObject({ kind: 'projectNotAssigned' })
    page.unmount()
    const picker = <AssignedProjectPicker value={{ projectId: null }} onChange={() => {}} />
    const allowed = await renderWithSession(picker, engineering)
    fireEvent.click(screen.getByRole('button', { name: 'Project' }))
    const engineeringChoices = within(screen.getByRole('dialog', { name: 'Project' }))
    expect(await engineeringChoices.findByRole('button', { name: 'Calculus' })).toBeInTheDocument()
    expect(engineeringChoices.getByRole('button', { name: 'Shared' })).toBeInTheDocument()
    expect(engineeringChoices.queryByRole('button', { name: 'Anatomy' })).toBeNull()
    allowed.unmount()
    await renderWithSession(picker, physiology)
    fireEvent.click(screen.getByRole('button', { name: 'Project' }))
    const physiologyChoices = within(screen.getByRole('dialog', { name: 'Project' }))
    expect(await physiologyChoices.findByRole('button', { name: 'Anatomy' })).toBeInTheDocument()
    expect(physiologyChoices.getByRole('button', { name: 'Shared' })).toBeInTheDocument()
    expect(physiologyChoices.queryByRole('button', { name: 'Calculus' })).toBeNull()
  })

  it('requires an access choice when creating a project and supports several groups', async () => {
    const { manager } = setup()
    await renderWithSession(<ProjectsPage />, manager)
    fireEvent.click(await screen.findByRole('button', { name: 'New project' }))
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.change(dialog.getByRole('textbox', { name: 'Project name' }), {
      target: { value: 'Study skills' },
    })
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()
    fireEvent.click(dialog.getByRole('radio', { name: 'Selected study groups only' }))
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Engineering' }))
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Physiotherapy' }))
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const workspace = await manager.getWorkspace()
    const study = workspace.projects.find(({ name }) => name === 'Study skills')!
    expect(workspace.study?.groups.every(({ projectIds }) => projectIds.includes(study.id))).toBe(
      true,
    )
    expect(workspace.study?.sharedProjectIds).not.toContain(study.id)
  })

  it('renames without changing access or dropping old metadata and shows no GitHub integrations', async () => {
    const { manager, store } = setup()
    const baseline = (await manager.getWorkspace()).study
    await renderWithSession(<ProjectsPage />, manager)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Dynamics' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByRole('radio', { name: 'Keep current access' })).toBeChecked()
    fireEvent.change(dialog.getByRole('textbox', { name: 'Project name' }), {
      target: { value: 'Applied dynamics' },
    })
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await manager.getWorkspace()).study).toEqual(baseline)
    expect(store.dump()['workspace.json']).toMatchObject({
      projects: expect.arrayContaining([
        {
          id: 'Dynamics',
          name: 'Applied dynamics',
          color: '#123456',
          archived: false,
          repos: ['demo/dynamics'],
          board: 'users/demo/projects/1',
          legacyProject: true,
        },
      ]),
      tags,
    })
    expect(screen.queryByText(/GitHub board|legacy tag/i)).toBeNull()
  })
})
