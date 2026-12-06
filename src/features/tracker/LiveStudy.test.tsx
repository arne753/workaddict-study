import { act, fireEvent, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { createMemoryAdapter, MemoryFileStore } from '../../storage'
import { renderWithSession } from '../../test/renderWithSession'
import { TIMER_POLL_MS } from '../data/hooks'
import { TeamNow } from './TeamNow'
import { TimerBar } from './TimerBar'

it('refreshes two independent sessions and keeps a stopped timer’s last message', async () => {
  vi.useFakeTimers()
  try {
    const store = new MemoryFileStore()
    const alice = { login: 'alice', avatarUrl: null }
    const bob = { login: 'bob', avatarUrl: null }
    const admin = createMemoryAdapter(alice, {
      store,
      collaborators: [alice, bob],
      admins: ['alice'],
    })
    const worker = createMemoryAdapter(bob, {
      store,
      collaborators: [alice, bob],
      admins: ['alice'],
    })
    const editor = await renderWithSession(<TimerBar />, admin)
    const observer = await renderWithSession(<TeamNow />, worker)
    const editorPage = within(editor.container)
    const observerPage = within(observer.container)
    const advance = async (ms: number) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms)
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30)
      })
    }
    await advance(30)
    fireEvent.change(editorPage.getByLabelText('What are you working on?'), {
      target: { value: 'First question' },
    })
    fireEvent.click(editorPage.getByRole('button', { name: 'Start' }))
    await advance(TIMER_POLL_MS)
    expect(observerPage.getByText('First question')).toBeInTheDocument()
    fireEvent.change(editorPage.getByLabelText('What are you working on?'), {
      target: { value: 'Can anyone explain exercise 4?' },
    })
    fireEvent.keyDown(editorPage.getByLabelText('What are you working on?'), { key: 'Enter' })
    await advance(TIMER_POLL_MS)
    expect(observerPage.getByText('Can anyone explain exercise 4?')).toBeInTheDocument()
    expect(observerPage.getByText('1 tracking')).toBeInTheDocument()
    fireEvent.click(editorPage.getByRole('button', { name: 'Stop' }))
    await advance(TIMER_POLL_MS)
    expect(observerPage.getByText('Can anyone explain exercise 4?')).toBeInTheDocument()
    expect(observerPage.getByText('0 tracking')).toBeInTheDocument()
    expect(observerPage.getByTitle(/Last timer sync:/)).toHaveTextContent('Live')
  } finally {
    vi.useRealTimers()
  }
})
