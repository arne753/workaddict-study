import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AuthContext, useSessionData } from '../features/auth/AuthContext'
import { onAuthExpired } from '../features/auth/authEvents'
import { createMemoryAdapter, StorageError, type StorageAdapter } from '../storage'
import { fakeAuth } from '../test/fakeAuth'
import { SessionQueries } from './SessionQueries'

it('isolates query data and late authentication failures when switching sessions', async () => {
  const firstUser = { login: 'alice', avatarUrl: null }
  const nextUser = { login: 'bob', avatarUrl: null }
  const first = createMemoryAdapter(firstUser)
  const next = createMemoryAdapter(nextUser)
  let release!: () => void
  const blocked = new Promise<void>((resolve) => { release = resolve })
  const rejected = vi.fn()
  const expired = vi.fn()
  const stopListening = onAuthExpired(expired)
  const key = ['history'] as const

  function Probe() {
    const { user } = useSessionData()
    const client = useQueryClient()
    const query = useQuery({ queryKey: key, queryFn: async () => user.login })
    const update = useMutation({ mutationFn: async () => {
      await blocked
      client.setQueryData(key, 'late alice data')
      throw new StorageError('auth')
    }, onError: rejected })
    return <><output>{query.data}</output><button type="button" onClick={() => update.mutate()}>Write</button></>
  }

  const session = (adapter: StorageAdapter, user: typeof firstUser, branch: string) => (
    <AuthContext.Provider value={fakeAuth({ status: 'ready', adapter, user,
      session: { mode: 'github', repo: 'synthetic/isolation', branch, token: 'synthetic' } })}>
      <SessionQueries><Probe /></SessionQueries>
    </AuthContext.Provider>
  )

  try {
    const page = render(session(first, firstUser, 'first'))
    await screen.findByText('alice')
    fireEvent.click(screen.getByRole('button', { name: 'Write' }))
    page.rerender(session(next, nextUser, 'second'))
    expect(screen.queryByText('alice')).not.toBeInTheDocument()
    await screen.findByText('bob')
    release()
    await waitFor(() => expect(rejected).toHaveBeenCalled())
    expect(expired).not.toHaveBeenCalled()
    expect(screen.getByText('bob')).toBeInTheDocument()
    expect(screen.queryByText('late alice data')).not.toBeInTheDocument()
  } finally {
    stopListening()
  }
})
