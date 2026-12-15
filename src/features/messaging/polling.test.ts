import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MessageError } from './client'
import { messagingPollMs, useMessagePoll } from './polling'

let visibility: DocumentVisibilityState
const scope = {}

async function advance(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

function show(next: DocumentVisibilityState) {
  visibility = next
  act(() => { document.dispatchEvent(new Event('visibilitychange')) })
}

beforeEach(() => {
  vi.useFakeTimers()
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('messaging polling', () => {
  it('uses the visible cadence and refreshes immediately after opening, switching or returning', async () => {
    const update = vi.fn(async () => {})
    const { rerender } = renderHook(({ delay, revision }) => useMessagePoll(update, delay, true, revision, scope), {
      initialProps: { delay: messagingPollMs.dashboard, revision: 0 },
    })
    await advance(0)
    await advance(19_999)
    expect(update).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(update).toHaveBeenCalledTimes(2)
    rerender({ delay: messagingPollMs.inbox, revision: 1 })
    await advance(0)
    expect(update).toHaveBeenCalledTimes(3)
    await advance(10_000)
    expect(update).toHaveBeenCalledTimes(4)
    rerender({ delay: messagingPollMs.thread, revision: 2 })
    await advance(0)
    rerender({ delay: messagingPollMs.thread, revision: 3 })
    await advance(0)
    expect(update).toHaveBeenCalledTimes(6)
    await advance(4_000)
    expect(update).toHaveBeenCalledTimes(7)
    show('hidden')
    await advance(60_000)
    expect(update).toHaveBeenCalledTimes(7)
    show('visible')
    await advance(0)
    expect(update).toHaveBeenCalledTimes(8)
  })

  it('coalesces revisions while a request is pending and waits for cancellation to settle', async () => {
    let finish!: () => void
    const update = vi.fn<(signal: AbortSignal) => Promise<void>>().mockImplementationOnce(() =>
      new Promise<void>((resolve) => { finish = resolve })).mockResolvedValue(undefined)
    const { rerender } = renderHook(({ revision }) => useMessagePoll(update, 4_000, true, revision, scope), {
      initialProps: { revision: 0 },
    })
    await advance(0)
    rerender({ revision: 1 })
    rerender({ revision: 2 })
    await advance(5_000)
    expect(update).toHaveBeenCalledTimes(1)
    show('hidden')
    expect(update.mock.calls[0]?.[0].aborted).toBe(true)
    show('visible')
    await advance(5_000)
    expect(update).toHaveBeenCalledTimes(1)
    await act(async () => { finish() })
    await advance(0)
    expect(update).toHaveBeenCalledTimes(2)
  })

  it('honors Retry-After across refresh and visibility changes, then backs off on failures', async () => {
    const update = vi.fn<() => Promise<void>>()
      .mockRejectedValueOnce(new MessageError(429, 30_000))
      .mockRejectedValueOnce(new TypeError('Network unavailable'))
      .mockResolvedValue(undefined)
    const { rerender } = renderHook(({ revision }) => useMessagePoll(update, 4_000, true, revision, scope), {
      initialProps: { revision: 0 },
    })
    await advance(0)
    rerender({ revision: 1 })
    show('hidden')
    show('visible')
    await advance(29_999)
    expect(update).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(update).toHaveBeenCalledTimes(2)
    await advance(9_999)
    expect(update).toHaveBeenCalledTimes(2)
    await advance(1)
    expect(update).toHaveBeenCalledTimes(3)
    await advance(4_000)
    expect(update).toHaveBeenCalledTimes(4)
  })
})
