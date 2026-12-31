import { useEffect, useEffectEvent, useRef } from 'react'
import { MessageError, type MessagingClient } from './client'

export const messagingPollMs = { dashboard: 20_000, inbox: 10_000, thread: 4_000 }

export function useMessagePoll(
  update: (signal: AbortSignal) => Promise<void>, delay: number, enabled: boolean, revision: number,
  scope: Pick<MessagingClient, 'pollDelay'> | null,
) {
  const poll = useEffectEvent(update)
  const interval = useEffectEvent(() => scope?.pollDelay?.(delay) ?? delay)
  const inFlight = useRef<Promise<void> | null>(null)
  const refresh = useRef<() => void>(null)

  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let request: AbortController | undefined
    let disposed = false
    let queued = false
    let failures = 0
    let resumeAt = 0

    function schedule(wait: number) {
      clearTimeout(timer)
      if (disposed || document.visibilityState === 'hidden') return
      timer = setTimeout(() => void tick(), Math.min(2_147_483_647, Math.max(wait, resumeAt - Date.now())))
    }

    function wake() {
      queued = true
      if (!request) schedule(0)
    }

    async function tick() {
      if (disposed || document.visibilityState === 'hidden') return
      if (Date.now() < resumeAt) { schedule(0); return }
      if (inFlight.current) {
        await inFlight.current
        if (queued && !request) schedule(0)
        return
      }
      queued = false
      const controller = new AbortController()
      request = controller
      const pending = Promise.resolve().then(async () => {
        if (controller.signal.aborted) return
        try {
          await poll(controller.signal)
          if (!controller.signal.aborted) { failures = 0; resumeAt = 0 }
        } catch (error) {
          if (controller.signal.aborted) return
          const backoff = Math.min(60_000, 5_000 * 2 ** failures++)
          const retryAfter = error instanceof MessageError ? error.retryAfterMs ?? 0 : 0
          resumeAt = Date.now() + Math.max(backoff, retryAfter)
        }
      })
      inFlight.current = pending
      await pending
      inFlight.current = null
      request = undefined
      schedule(queued ? 0 : interval())
    }

    function onVisibilityChange() {
      if (document.visibilityState === 'visible') wake()
      else {
        clearTimeout(timer)
        request?.abort()
      }
    }

    window.addEventListener('study-message', wake)
    refresh.current = wake
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('study-message', wake)
      disposed = true
      refresh.current = null
      clearTimeout(timer)
      request?.abort()
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [enabled, scope])

  useEffect(() => { refresh.current?.() }, [delay, enabled, revision, scope])
}
