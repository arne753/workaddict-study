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
