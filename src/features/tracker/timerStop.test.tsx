import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { onlineManager, QueryClient } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { createMemoryAdapter, MemoryFileStore, StorageError } from '../../storage'
import { renderWithSession } from '../../test/renderWithSession'
import { keys } from '../data/hooks'
import { fakeDevice } from '../profiles/testVault'
import { resetVaultForTests } from '../profiles/vaultStore'
import { TimerBar } from './TimerBar'
import { TimerStopRecovery, TimerStopStatus } from './TimerStopStatus'
import * as cloud from './cloudStop'
import { stopJournal } from './stopRequest'
import { useTimerActions } from './useTimerActions'

function fixture(name: string) {
  const alice = { login: 'alice', avatarUrl: null }
  const timer = {
    id: name, login: alice.login, start: new Date(Date.now() - 3_600_000).toISOString(),
    description: 'Synthetic study', projectId: null, tagIds: [],
  }
  const store = new MemoryFileStore({ 'timers/alice.json': timer })
  const makeAdapter = () => createMemoryAdapter(alice, { store, collaborators: [alice], admins: ['alice'] })
  const session = { mode: 'github', repo: 'synthetic/timer-' + name, branch: 'test', token: 'fake' } as const
  const render = (adapter = makeAdapter(), client = new QueryClient(), child = <TimerBar />) =>
    renderWithSession(<><TimerStopRecovery /><TimerStopStatus />{child}</>, adapter, client, session)
  return { timer, makeAdapter, render, journal: () => stopJournal(session, alice.login) }
}

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  onlineManager.setOnline(true)
  resetVaultForTests()
})

async function clickStop(view: Pick<typeof screen, 'findByRole'> = screen) {
  const stop = await view.findByRole('button', { name: 'Stop' })
  await waitFor(() => expect(stop).toBeEnabled())
  fireEvent.click(stop)
}

it('resumes an interrupted stop after refresh and saves the original click time', async () => {
  const { timer, makeAdapter, render, journal } = fixture('interrupted')
  const first = makeAdapter()
  const interrupted = vi.spyOn(first, 'stopTimer').mockImplementation(() => new Promise(() => {}))
  const page = await render(first)
  await clickStop()
  await waitFor(() => expect(interrupted).toHaveBeenCalledOnce())
  expect(screen.getByText('Saving stop… Keep this page open until confirmed.')).toBeVisible()
  const end = interrupted.mock.calls[0]![0]!.toISOString()
  const key = (await journal())!.storageKey
  expect(localStorage.getItem(key)).toMatch(/"iv":"[^"]+","data":"/)
  expect(localStorage.getItem(key)).not.toContain(timer.description)
  expect(localStorage.getItem(key)).not.toContain(end)
  expect(await first.getTimer()).toMatchObject({ id: timer.id })
  expect(await first.listAllEntries()).toEqual([])
  page.unmount()

  const reopened = makeAdapter()
  await render(reopened)
  await waitFor(async () => expect(await reopened.getTimer()).toBeNull())
  await waitFor(() => expect(localStorage.getItem(key)).toBeNull())
  expect(await reopened.listAllEntries()).toEqual([expect.objectContaining({ id: timer.id, end })])
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
})

it('shows a failed offline stop after reload and retries with the original end', async () => {
  const { timer, makeAdapter, render, journal } = fixture('offline')
  const first = makeAdapter()
  const stop = vi.spyOn(first, 'stopTimer').mockRejectedValueOnce(new StorageError('offline'))
  const page = await render(first)
  const button = await screen.findByRole('button', { name: 'Stop' })
  await waitFor(() => expect(button).toBeEnabled())
  act(() => onlineManager.setOnline(false))
  fireEvent.click(button)
  await screen.findByText(/The timer stop could not be confirmed/)
  expect(stop).toHaveBeenCalledOnce()
  const end = stop.mock.calls[0]![0]!.toISOString()
  expect(await first.getTimer()).toMatchObject({ id: timer.id })
  expect(await first.listAllEntries()).toEqual([])
  await waitFor(async () => expect((await (await journal())?.read())?.status).toBe('failed'))
  page.unmount()

  onlineManager.setOnline(true)
  const reopened = makeAdapter()
  await render(reopened)
  fireEvent.click(await screen.findByRole('button', { name: 'Retry stop' }))
  await waitFor(async () => expect(await reopened.getTimer()).toBeNull())
  expect(await reopened.listAllEntries()).toEqual([expect.objectContaining({ id: timer.id, end })])
})

it('preserves a newer timer if another tab saved the original stop before the retry', async () => {
  const { timer, makeAdapter, render } = fixture('lost-response')
  const writer = makeAdapter()
  const other = makeAdapter()
  await other.init()
  const stop = writer.stopTimer.bind(writer)
  vi.spyOn(writer, 'stopTimer').mockImplementationOnce(async (...args) => {
    await stop(...args)
    await other.startTimer({ description: 'New timer', projectId: null, tagIds: [] })
    throw new StorageError('timeout')
  })
  await render(writer)
  await clickStop()
  const retry = await screen.findByRole('button', { name: 'Retry stop' })
  expect(await other.getTimer()).toMatchObject({ description: 'New timer' })
  await waitFor(() => expect(retry).toBeEnabled())
  fireEvent.click(retry)
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry stop' })).toBeNull())
  expect(await other.getTimer()).toMatchObject({ description: 'New timer' })
  expect(await other.listAllEntries()).toEqual([expect.objectContaining({ id: timer.id })])
  expect(await screen.findByDisplayValue('New timer')).toBeVisible()
})

it('removes the stopped timer in a second tab and ignores delayed snapshots of that ID', async () => {
  const { timer, makeAdapter, render, journal } = fixture('stale')
  const key = (await journal())!.storageKey
  const first = makeAdapter()
  const second = makeAdapter()
  const client = new QueryClient()
  const writer = await render(first)
  const spectator = await render(second, client)
  const writerStop = within(writer.container)
  const spectatorStop = within(spectator.container)
  await spectatorStop.findByRole('button', { name: 'Stop' })
  const stop = first.stopTimer.bind(first)
  let pending: string | null = null
  vi.spyOn(first, 'stopTimer').mockImplementationOnce((...args) => {
    pending = localStorage.getItem(key)
    return stop(...args)
  })
  await clickStop(writerStop)
  await waitFor(() => expect(pending).not.toBeNull())
  await waitFor(() => expect(localStorage.getItem(key)).toBeNull())
  expect(pending).not.toBeNull()
  // Storage notifications are delivered by the browser to the other tab only.
  await act(async () => window.dispatchEvent(new StorageEvent('storage', { key, oldValue: pending })))
  await waitFor(() => expect(spectatorStop.queryByRole('button', { name: 'Stop' })).toBeNull())

  const newer = { ...timer, id: 'newer', description: 'Newer timer' }
  vi.spyOn(second, 'listTimers').mockResolvedValueOnce([timer]).mockResolvedValueOnce([newer])
  vi.spyOn(second, 'listStudyTimers')
    .mockResolvedValueOnce({ timers: [timer], timerRevision: 'old' })
    .mockResolvedValueOnce({ timers: [newer], timerRevision: 'new' })
  await act(async () => client.invalidateQueries({ queryKey: keys.timers }))
  expect(spectatorStop.queryByRole('button', { name: 'Stop' })).toBeNull()
  await act(async () => client.invalidateQueries({ queryKey: keys.timers }))
  expect(await spectatorStop.findByDisplayValue('Newer timer')).toBeVisible()
  expect(await second.getTimer()).toBeNull()
  expect(await second.listAllEntries()).toEqual([expect.objectContaining({ id: timer.id })])
})

it('allows a new manual submission to revise an invalid stop after it fails', async () => {
  const { timer, makeAdapter, render } = fixture('manual-revision')
  const adapter = makeAdapter()
  const stop = vi.spyOn(adapter, 'stopTimer').mockRejectedValueOnce(new StorageError('projectNotAssigned'))
  const end = new Date()
  const revisedStart = new Date(Date.parse(timer.start) + 60_000).toISOString()
  function Controls() {
    const actions = useTimerActions()
    return (
      <>
        <button disabled={!actions.timer || actions.busy} onClick={() =>
          actions.stopTimerAt(end, actions.timer, { projectId: 'revoked', start: timer.start })}>First manual stop</button>
        <button disabled={!actions.timer || actions.busy} onClick={() =>
          actions.stopTimerAt(end, actions.timer, { projectId: null, start: revisedStart })}>Corrected manual stop</button>
      </>
    )
  }
  await render(adapter, undefined, <Controls />)
  const first = screen.getByRole('button', { name: 'First manual stop' })
  await waitFor(() => expect(first).toBeEnabled())
  fireEvent.click(first)
  await screen.findByText(/The timer stop could not be confirmed/)
  const revised = screen.getByRole('button', { name: 'Corrected manual stop' })
  await waitFor(() => expect(revised).toBeEnabled())
  fireEvent.click(revised)
  await waitFor(async () => expect(await adapter.getTimer()).toBeNull())
  expect(stop).toHaveBeenCalledTimes(2)
  expect(await adapter.listAllEntries()).toEqual([expect.objectContaining({ id: timer.id, start: revisedStart, end: end.toISOString() })])
})

it('settles a late local failure after a different request for the same timer completed in another tab', async () => {
  const { timer, makeAdapter, render, journal } = fixture('concurrent-stop')
  const storage = (await journal())!
  const first = makeAdapter()
  let reject!: (error: Error) => void
  const stop = vi.spyOn(first, 'stopTimer').mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
  await render(first)
  await clickStop()
  await waitFor(() => expect(stop).toHaveBeenCalledOnce())
  const pending = (await storage.read())!
  await storage.write({ ...pending, request: { ...pending.request, id: 'peer-request' } })
  const peer = localStorage.getItem(storage.storageKey)
  await storage.write(pending)

  const other = makeAdapter()
  await other.init()
  await other.stopTimer(new Date(), { login: timer.login, timerId: timer.id })
  await act(async () => window.dispatchEvent(new StorageEvent('storage', { key: storage.storageKey, oldValue: peer })))
  await waitFor(() => expect(screen.queryByText('Saving stop… Keep this page open until confirmed.')).toBeNull())
  reject(new StorageError('timeout'))

  await waitFor(() => expect(screen.getByRole('button', { name: 'Start' })).toBeEnabled())
  expect(screen.queryByRole('button', { name: 'Retry stop' })).toBeNull()
  expect(await storage.read()).toBeNull()
  expect(await other.listAllEntries()).toEqual([expect.objectContaining({ id: timer.id })])
})

it('unblocks Start if a peer completes the timer during startup recovery', async () => {
  const { timer, makeAdapter, render, journal } = fixture('recovery-race')
  const storage = (await journal())!
  const end = new Date().toISOString()
  await storage.write({ status: 'pending', request: { id: 'initial-stop', timerId: timer.id, start: timer.start, end } })
  const encrypted = localStorage.getItem(storage.storageKey)
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const read = storage.read.bind(storage)
  let captured = false
  vi.spyOn(storage, 'read').mockImplementationOnce(async () => {
    const request = await read()
    captured = true
    await gate
    return request
  })
  const writer = makeAdapter()
  const stop = vi.spyOn(writer, 'stopTimer')
  await render(writer)
  await waitFor(() => expect(captured).toBe(true))
  const peer = makeAdapter()
  await peer.init()
  await peer.stopTimer(new Date(end), { login: timer.login, timerId: timer.id })
  localStorage.removeItem(storage.storageKey)
  await act(async () => window.dispatchEvent(new StorageEvent('storage', { key: storage.storageKey, oldValue: encrypted })))
  const start = await screen.findByRole('button', { name: 'Start' })
  expect(start).toBeDisabled()
  release()
  await waitFor(() => expect(start).toBeEnabled())
  expect(stop).not.toHaveBeenCalled()
})

it('recovers the vault-encrypted stop after same-profile credential replacement', async () => {
  const vault = fakeDevice().tab()
  await vault.create()
  resetVaultForTests(vault)
  const session = { mode: 'github', repo: 'synthetic/vault-test', branch: 'test', token: 'old-token' } as const
  const original = await stopJournal(session, 'alice', 'saved-profile')
  const request = {
    id: 'opaque-request', timerId: 'private-timer', start: '2026-10-28T13:00:00.000Z',
    end: '2026-10-28T15:00:00.000Z', description: 'Private draft',
  }
  await original?.write({ status: 'failed', request })
  expect(localStorage.getItem(original!.storageKey)).not.toContain('Private draft')
  const replacement = await stopJournal({ ...session, token: 'new-token' }, 'alice', 'saved-profile')
  expect(await replacement?.read()).toMatchObject({ status: 'failed', request })
  const otherBranch = await stopJournal({ ...session, branch: 'other' }, 'alice', 'saved-profile')
  expect(await otherBranch?.read()).toBeNull()
})

it('distinguishes durable acceptance from sync and checks a delayed receipt on reopen', async () => {
  const { render, journal, makeAdapter, timer } = fixture('accepted')
  const adapter = makeAdapter()
  const direct = vi.spyOn(adapter, 'stopTimer')
  let release!: () => void
  const pause = new Promise<void>(resolve => { release = resolve })
  const post = vi.spyOn(cloud, 'cloudStop').mockImplementationOnce(async (_s, _actor, _stop, accepted) => {
    await accepted()
    await pause
    return 'delayed'
  }).mockRejectedValueOnce(new StorageError('offline')).mockResolvedValueOnce('saved')
  const page = await render(adapter)
  await clickStop()
  await screen.findByText(/Stop accepted by Cloudflare/)
  await waitFor(async () => expect((await (await journal())?.read())?.status).toBe('accepted'))
  release()
  await screen.findByText(/GitHub sync is taking longer/)
  await waitFor(async () => expect((await (await journal())?.read())?.status).toBe('delayed'))
  page.unmount()
  const offline = await render(adapter)
  await screen.findByText(/GitHub sync is taking longer/)
  await waitFor(async () => expect((await (await journal())?.read())?.status).toBe('delayed'))
  offline.unmount()
  await render(adapter)
  await waitFor(async () => expect(await (await journal())?.read()).toBeNull())
  expect(post).toHaveBeenCalledTimes(3)
  expect(post.mock.calls[1]![2]).toMatchObject({ timerId: timer.id, end: post.mock.calls[0]![2].end, id: post.mock.calls[0]![2].id })
  expect(direct).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
})

it('prevents Continue from changing an accepted end while GitHub is delayed', async () => {
  const { render, makeAdapter, journal } = fixture('switch')
  const adapter = makeAdapter()
  const start = vi.spyOn(adapter, 'startTimer')
  vi.spyOn(cloud, 'cloudStop').mockResolvedValueOnce('delayed')
  function Controls() {
    const actions = useTimerActions()
    return <><button disabled={actions.busy || !actions.timer} onClick={actions.stopTimer}>Stop</button>
      <button onClick={() => actions.startTimer({ description: '', projectId: null, tagIds: [] })}>Continue</button></>
  }
  await render(adapter, undefined, <Controls />)
  await clickStop()
  await screen.findByText(/GitHub sync is taking longer/)
  // React renders the delayed notice before the encrypted journal write resolves.
  const storage = (await journal())!
  await waitFor(async () => expect((await storage.read())?.status).toBe('delayed'))
  const saved = await storage.read()
  await act(async () => { fireEvent.click(screen.getByText('Continue')) })
  expect(start).not.toHaveBeenCalled()
  expect(await (await journal())!.read()).toEqual(saved)
})
