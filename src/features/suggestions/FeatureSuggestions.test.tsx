import { onlineManager, QueryClient } from '@tanstack/react-query'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import '../../i18n'
import { createMemoryAdapter, MemoryFileStore, StorageError } from '../../storage'
import { renderWithSession } from '../../test/renderWithSession'
import { keys } from '../data/hooks'
import { TeamNow } from '../tracker/TeamNow'

it('refreshes the shared board on the existing Dashboard history refresh and resolves workspace names', async () => {
  const alice = { login: 'alice', avatarUrl: null }
  const bob = { login: 'bob', avatarUrl: null }
  const store = new MemoryFileStore({
    'preferences/workspace/display-names.json': { names: { alice: 'Alice Example', bob: 'Bob Example' } },
  })
  const options = { store, collaborators: [alice, bob], admins: ['alice'] }
  const owner = createMemoryAdapter(alice, options)
  const worker = createMemoryAdapter(bob, options)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await renderWithSession(<TeamNow showPageHeader />, worker, client)
  const suggest = await screen.findByRole('button', { name: 'Suggest' })
  const empty = suggest.closest('section')!
  expect(empty).toHaveTextContent(/^Suggest$/)
  expect(screen.queryByRole('button', { name: /Go to feature suggestions/ })).toBeNull()
  expect(within(empty).queryByRole('heading')).not.toBeInTheDocument()
  await waitFor(() => expect(client.getQueryData(keys.entriesAll)).toMatchObject({ featureSuggestionsRevision: '' }))

  const refresh = () => act(async () => { await client.refetchQueries({ queryKey: keys.entriesAll, exact: true }) })
  const reads = vi.spyOn(worker, 'getFeatureSuggestions')
  reads.mockRejectedValueOnce(new StorageError('offline'))
  const [proposal] = await owner.addFeatureSuggestion('Study notes', 'Keep notes beside calendar blocks.')
  await owner.setFeatureSuggestionVote(proposal!.id, 'support')
  await refresh()
  await waitFor(() => expect(client.getQueryState(keys.featureSuggestions)?.status).toBe('error'))
  reads.mockResolvedValueOnce({ active: [], revision: '' })
  await refresh()
  await waitFor(() => expect(client.getQueryState(keys.featureSuggestions)?.status).toBe('success'))
  await refresh()
  const board = await screen.findByRole('region', { name: 'Feature suggestions' })
  expect(screen.getByRole('button', { name: 'Go to feature suggestions, 1 unanswered' })).toHaveTextContent('1')
  expect(reads).toHaveBeenLastCalledWith(true)
  expect(within(board).getByText('Alice Example')).toBeInTheDocument()
  expect(within(board).queryByRole('button', { name: 'Complete Study notes' })).not.toBeInTheDocument()
  expect(within(board).queryByRole('button', { name: 'Delete Study notes' })).not.toBeInTheDocument()
  fireEvent.click(within(board).getByRole('button', { name: 'Support votes (1)' }))
  expect(await screen.findByRole('region', { name: 'Support votes (1)' })).toHaveTextContent('Alice Example')
  fireEvent.keyDown(document, { key: 'Escape' })

  fireEvent.click(within(board).getByRole('button', { name: 'Neutral' }))
  const neutral = await within(board).findByRole('button', { name: 'Neutral votes (1)' })
  fireEvent.click(neutral)
  expect(await screen.findByRole('region', { name: 'Neutral votes (1)' })).toHaveTextContent('Bob Example')
  expect(screen.getByRole('button', { name: 'Go to feature suggestions' }).querySelector('.suggestions-badge')).toBeNull()
  await waitFor(() => expect(within(board).getByRole('button', { name: 'Against' })).toBeEnabled())

  const vote = worker.setFeatureSuggestionVote.bind(worker)
  let release!: () => void
  const response = new Promise<void>((resolve) => { release = resolve })
  vi.spyOn(worker, 'setFeatureSuggestionVote').mockImplementationOnce(async (id, reaction) => {
    const active = await vote(id, reaction)
    await response
    return active
  })
  fireEvent.click(within(board).getByRole('button', { name: 'Against' }))
  await waitFor(async () => expect((await owner.getFeatureSuggestions()).active[0]?.votes.bob).toBe('against'))
  await owner.closeFeatureSuggestion(proposal!.id, 'complete')
  await refresh()
  await waitFor(() => expect(empty).toHaveTextContent(/^Suggest$/))
  await act(async () => release())
  await waitFor(() => expect(suggest).toHaveAttribute('aria-disabled', 'false'))
  expect(reads).toHaveBeenLastCalledWith(true)
  expect(empty).toHaveTextContent(/^Suggest$/)
  expect(screen.queryByRole('button', { name: /Go to feature suggestions/ })).toBeNull()
})

it('prioritizes unanswered proposals and updates the header and selected vote while a vote saves', async () => {
  const member = { login: 'BOB', avatarUrl: null }
  const proposal = { description: 'Details', createdAt: '2026-12-01T10:00:00Z' }
  const store = new MemoryFileStore({
    'suggestions.json': { active: [
      { ...proposal, id: 'answered', name: 'Already answered', author: 'alice', votes: { bob: 'neutral', carol: 'support' } },
      { ...proposal, id: 'own', name: 'My idea', author: 'bob', votes: { alice: 'support', carol: 'support' } },
      { ...proposal, id: 'open', name: 'Needs an answer', author: 'carol', votes: {} },
    ] },
  })
  const adapter = createMemoryAdapter(member, { store })
  const read = vi.spyOn(adapter, 'getFeatureSuggestions')
  const messaging = { header: <button type="button">Messages</button>, member: () => null }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const renderBoard = () => renderWithSession(<TeamNow showPageHeader messages={messaging} />, adapter, client)
  const mounted = await renderBoard()
  const header = await screen.findByRole('button', { name: 'Go to feature suggestions, 1 unanswered' })
  expect(header.previousElementSibling).toBe(screen.getByRole('button', { name: 'Messages' }))
  const board = screen.getByRole('region', { name: 'Feature suggestions' })
  const heading = within(board).getByRole('heading', { name: 'Feature suggestions' })
  const scroll = vi.fn()
  Object.defineProperty(heading, 'scrollIntoView', { value: scroll })
  fireEvent.click(header)
  expect(scroll).toHaveBeenCalledWith({ block: 'start' })
  expect(heading).toHaveFocus()
  expect(read).toHaveBeenCalledTimes(1)
  const order = () => within(board).getAllByRole('heading', { level: 3 }).map((node) => node.textContent)
  expect(order()).toEqual(['Needs an answer', 'My idea', 'Already answered'])
  const unanswered = within(board).getByText('Awaiting your vote').closest('li')!

  const save = adapter.setFeatureSuggestionVote.bind(adapter)
  let release!: () => void
  const waiting = new Promise<void>((resolve) => { release = resolve })
  vi.spyOn(adapter, 'setFeatureSuggestionVote').mockImplementationOnce(async (id, reaction) => {
    await waiting
    return save(id, reaction)
  })
  const against = within(unanswered).getByRole('button', { name: 'Against' })
  fireEvent.click(against)
  try {
    await waitFor(() => expect(header).toHaveAccessibleName('Go to feature suggestions'))
    expect(against).toHaveAttribute('aria-pressed', 'true')
    expect(order()).toEqual(['My idea', 'Already answered', 'Needs an answer'])
    expect(read).toHaveBeenCalledTimes(1)
    mounted.unmount()
    await renderBoard()
    expect(await screen.findByRole('button', { name: 'Go to feature suggestions' })).toBeVisible()
    const newBoard = screen.getByRole('region', { name: 'Feature suggestions' })
    expect(within(newBoard).getAllByRole('button', { name: 'Support' })
      .every((button) => (button as HTMLButtonElement).disabled)).toBe(true)
    expect(read).toHaveBeenCalledTimes(1)
  } finally {
    await act(async () => release())
  }
  const nextBoard = screen.getByRole('region', { name: 'Feature suggestions' })
  const row = within(nextBoard).getByRole('heading', { name: 'Needs an answer' }).closest('li')!
  const nextAgainst = within(row).getByRole('button', { name: 'Against' })
  await waitFor(() => expect(nextAgainst).toBeEnabled())
  read.mockRejectedValueOnce(new StorageError('timeout'))
  fireEvent.click(nextAgainst)
  const notice = await screen.findByText('Your change was saved. The suggestions board could not refresh.')
  await waitFor(() => expect(nextAgainst).toBeEnabled())
  await act(async () => {
    client.getMutationCache().clear()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(screen.getByRole('button', { name: 'Go to feature suggestions, 1 unanswered' })).toHaveTextContent('1')
  expect(within(nextBoard).getAllByRole('heading', { level: 3 })[0]).toHaveTextContent('Needs an answer')

  await adapter.setFeatureSuggestionVote('open', 'support')
  fireEvent.click(within(notice.parentElement!).getByRole('button', { name: 'Retry' }))
  expect(await screen.findByRole('button', { name: 'Go to feature suggestions' })).toBeVisible()
  expect(within(row).getByRole('button', { name: 'Support' })).toHaveAttribute('aria-pressed', 'true')
})

it('reports a committed submission when refreshing fails and retries the read without adding again', async () => {
  const member = { login: 'alice', avatarUrl: null }
  const adapter = createMemoryAdapter(member)
  await renderWithSession(<TeamNow showPageHeader />, adapter)
  const suggest = await screen.findByRole('button', { name: 'Suggest' })
  const reads = vi.spyOn(adapter, 'getFeatureSuggestions')
  const writes = vi.spyOn(adapter, 'addFeatureSuggestion')
  reads.mockRejectedValueOnce(new StorageError('timeout'))

  fireEvent.click(suggest)
  const form = await screen.findByRole('dialog', { name: 'Suggest' })
  fireEvent.change(within(form).getByLabelText('Feature name'), { target: { value: 'Notes' } })
  fireEvent.change(within(form).getByLabelText('Clear description'), { target: { value: 'Add notes to the calendar.' } })
  fireEvent.click(within(form).getByRole('button', { name: 'Save' }))
  const notice = await screen.findByText('Your change was saved. The suggestions board could not refresh.')
  expect(form).not.toBeInTheDocument()
  expect(suggest).toHaveAttribute('aria-disabled', 'true')
  try {
    act(() => onlineManager.setOnline(false))
    reads.mockRejectedValueOnce(new StorageError('offline'))
    fireEvent.click(within(notice.parentElement!).getByRole('button', { name: 'Retry' }))
    const offline = await screen.findByText('Your change was saved. The suggestions board could not refresh.')
    expect(offline.parentElement).toContainElement(within(offline.parentElement!).getByRole('button', { name: 'Retry' }))
  } finally {
    act(() => onlineManager.setOnline(true))
  }
  const retry = await screen.findByText('Your change was saved. The suggestions board could not refresh.')
  fireEvent.click(within(retry.parentElement!).getByRole('button', { name: 'Retry' }))
  expect(await screen.findByRole('heading', { name: 'Notes' })).toBeVisible()
  expect(suggest).toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(suggest)
  expect(screen.queryByRole('dialog', { name: 'Suggest' })).toBeNull()
  expect(writes).toHaveBeenCalledTimes(1)
})
