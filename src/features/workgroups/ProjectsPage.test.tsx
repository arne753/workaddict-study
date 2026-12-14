import { QueryClient } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createMemoryAdapter, MemoryFileStore } from '../../storage'
import { renderWithSession } from '../../test/renderWithSession'
import { keys } from '../data/hooks'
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
    fireEvent.click(screen.getByRole('button', { name: 'Assign groups' }))
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.click(dialog.getByRole('checkbox', { name: 'Engineering' }))
    const write = vi.spyOn(store, 'write')
    fireEvent.click(dialog.getByRole('button', { name: 'Apply to 2 projects' }))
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
  it('keeps selection across filters, distinguishes a page from all matches, and excludes hidden selections by default', async () => {
    const { manager, store } = setup()
    const current = await manager.getWorkspace()
    const projects = Array.from({ length: 42 }, (_, index) => ({
      id: `item-${index}`, name: `Methods ${index} II`, color: '#334455', archived: false,
    }))
    await store.write('workspace.json', () => ({ ...current, projects: [...projects, ...current.projects] }))
    await renderWithSession(<ProjectsPage />, manager)
    fireEvent.click(await screen.findByRole('button', { name: 'II' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all projects on this page' }))
    expect(screen.getByText('42 matching projects · 40 selected')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Select all 42 matching' }))
    expect(screen.getByText('42 matching projects · 42 selected')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('checkbox', { name: 'Select all projects on this page' })).toBeChecked()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a project' }), { target: { value: 'Methods 1 II' } })
    expect(screen.getByText('41 hidden by filters')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))
    const dialog = within(screen.getByRole('dialog'))
    const hidden = dialog.getByRole('checkbox', { name: /Include 41 selected/ })
    expect(hidden).not.toBeChecked()
    fireEvent.click(hidden)
    expect(dialog.getByRole('button', { name: 'Apply to 42 projects' })).toBeEnabled()
    fireEvent.click(hidden)
    fireEvent.click(dialog.getByRole('button', { name: 'Apply to 1 project' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((await manager.getWorkspace()).projects.filter(({ archived }) => archived).map(({ id }) => id)).toEqual(['item-1'])
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }))
    expect(screen.getByRole('searchbox')).toHaveValue('')
    expect(screen.getByRole('button', { name: 'II' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('all')
    expect(screen.getByText('46 matching projects · 0 selected')).toBeVisible()
  })
  it('shows row validation and saves a corrected paste in one guarded workspace write', async () => {
    const { manager, store } = setup()
    const current = await manager.getWorkspace()
    await store.write('workspace.json', () => ({ ...current, study: { ...current.study!, groups: [...current.study!.groups,
      { id: 'group-ii', name: 'Industriëlen', members: [], projectIds: [] }] } }))
    await renderWithSession(<ProjectsPage />, manager)
    fireEvent.click(await screen.findByRole('button', { name: 'Add projects in bulk' }))
    const dialog = within(screen.getByRole('dialog'))
    fireEvent.change(dialog.getByRole('textbox', { name: 'Project names, one per line' }), { target: { value: 'Mechanics II\n\nmechanics ii\nShared' } })
    fireEvent.click(dialog.getByRole('button', { name: 'Preview' }))
    expect(dialog.getByRole('button', { name: 'Create 4 projects' })).toBeDisabled()
    fireEvent.click(dialog.getByRole('button', { name: 'Remove 1 blank row' }))
    fireEvent.change(dialog.getByRole('textbox', { name: 'Project name, row 2' }), { target: { value: 'II Methods' } })
    fireEvent.change(dialog.getByRole('textbox', { name: 'Project name, row 3' }), { target: { value: 'General methods' } })
    fireEvent.change(dialog.getByRole('combobox', { name: 'Access, row 3' }), { target: { value: 'shared' } })
    const write = vi.spyOn(store, 'write')
    fireEvent.click(dialog.getByRole('button', { name: 'Create 3 projects' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(write.mock.calls.map(([path]) => path)).toEqual(['workspace.json'])
    const workspace = await manager.getWorkspace()
    const created = workspace.projects.slice(-3)
    expect(created.map(({ name }) => name)).toEqual(['Mechanics II', 'II Methods', 'General methods'])
    expect(new Set(created.map(({ color }) => color)).size).toBe(3)
    expect(workspace.study!.groups.at(-1)?.projectIds).toEqual(created.slice(0, 2).map(({ id }) => id))
    expect(workspace.study!.sharedProjectIds).toContain(created[2]?.id)
  })

  it('loads the deletion preview automatically, then confirms once and refreshes the affected caches', async () => {
    const { manager, store } = setup()
    const untouched = { ...entry, id: 'retain', projectId: 'Calculus' }
    await store.write('entries/carol/2026-03.json', () => [entry, untouched])
    await store.write('preferences/alice.json', () => ({ favoriteProjectIds: ['Dynamics', 'Calculus'] }))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const range = keys.entriesRange({ from: new Date('2026-03-01'), to: new Date('2026-04-01') })
    const preferences = [...keys.personalPreferences, 'demo', 'alice']
    client.setQueryData(keys.entriesAll, { entries: [entry, untouched], timerRevision: '[]', timerEpoch: 0 })
    client.setQueryData(range, [entry, untouched])
    client.setQueryData(preferences, { favoriteProjectIds: ['Dynamics', 'Calculus'], wrappedViews: {} })
    const remove = vi.spyOn(manager, 'deleteProjects')
    await renderWithSession(<ProjectsPage />, manager, client)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Dynamics' }))
    fireEvent.click(screen.getByRole('button', { name: 'Permanently delete' }))
    const dialog = within(screen.getByRole('dialog'))
    const confirm = dialog.getByRole('button', { name: 'Permanently delete' })
    expect(confirm).toBeDisabled()
    expect(dialog.getAllByRole('button').map((button) => button.textContent)).toEqual(['Cancel', 'Permanently delete'])
    expect(dialog.queryByRole('textbox')).toBeNull()
    expect(await dialog.findByText('Stored entries')).toBeVisible()
    expect(dialog.getByText('02:00:00')).toBeVisible()
    expect(dialog.getByText('Affected members')).toBeVisible()
    expect(confirm).toBeEnabled()
    act(() => { fireEvent.click(confirm); fireEvent.click(confirm) })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(remove).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('rowheader', { name: 'Dynamics' })).toBeNull()
    expect(client.getQueryData(keys.entriesAll)).toEqual({ entries: [untouched], timerRevision: '[]', timerEpoch: 0 })
    expect(client.getQueryData(range)).toEqual([untouched])
    expect(client.getQueryData(preferences)).toEqual({ favoriteProjectIds: ['Calculus'], wrappedViews: {} })
  })

  it('refreshes a stale deletion preview without automatically retrying the delete', async () => {
    const { manager, store } = setup()
    const remove = vi.spyOn(manager, 'deleteProjects')
    await renderWithSession(<ProjectsPage />, manager)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Dynamics' }))
    fireEvent.click(screen.getByRole('button', { name: 'Permanently delete' }))
    const dialog = within(screen.getByRole('dialog'))
    await dialog.findByText('02:00:00')
    await store.write('entries/carol/2026-03.json', () => [entry, { ...entry, id: 'concurrent' }])
    const confirm = dialog.getByRole('button', { name: 'Permanently delete' })
    fireEvent.click(confirm)
    expect(await dialog.findByText('04:00:00')).toBeVisible()
    expect(dialog.getByRole('alert')).toBeVisible()
    expect(remove).toHaveBeenCalledTimes(1)
    expect(await manager.listAllEntries()).toHaveLength(2)
    fireEvent.click(confirm)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await manager.listAllEntries()).toEqual([])
  })

  it('rejects a stale bulk preview instead of overwriting a concurrent edited project', async () => {
    const { manager } = setup()
    await renderWithSession(<ProjectsPage />, manager)
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Dynamics' }))
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))
    const dialog = within(screen.getByRole('dialog'))
    await manager.updateWorkspace((current) => ({ ...current, projects: current.projects.map((project) => project.id === 'Dynamics'
      ? { ...project, name: 'Concurrent dynamics' } : project) }), 'concurrent edit')
    fireEvent.click(dialog.getByRole('button', { name: 'Apply to 1 project' }))
    await waitFor(() => expect(dialog.getByRole('rowheader', { name: 'Concurrent dynamics' })).toBeInTheDocument())
    expect((await manager.getWorkspace()).projects.find(({ id }) => id === 'Dynamics')).toMatchObject({ name: 'Concurrent dynamics', archived: false })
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
