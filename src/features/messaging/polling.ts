import { useEffect, useRef } from 'react'

export function useMessagePoll(
  update: (signal: AbortSignal) => Promise<void>, delay: number, enabled: boolean, revision: number,
) {
  const callback = useRef(update)
  useEffect(() => { callback.current = update }, [update])
  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let request: AbortController | undefined
    function stop() {
      clearTimeout(timer)
      request?.abort()
    }
    function refresh() {
      stop()
      if (document.visibilityState === 'hidden') return
      const current = new AbortController()
      request = current
      void callback.current(current.signal).finally(() => {
        if (!current.signal.aborted) timer = setTimeout(refresh, delay)
      })
    }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [delay, enabled, revision])
}
