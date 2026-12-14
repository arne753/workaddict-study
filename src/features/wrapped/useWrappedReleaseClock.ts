import { useEffect, useState } from 'react'
import { nextStudyWeekRelease } from '../../domain/wrappedWeek'

export function useWrappedReleaseClock(zone: string) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | undefined
    const synchronize = () => {
      clearTimeout(timeout)
      const current = Date.now()
      setNow(current)
      timeout = setTimeout(synchronize, nextStudyWeekRelease(current, zone) - current)
    }
    synchronize()
    document.addEventListener('visibilitychange', synchronize)
    window.addEventListener('pageshow', synchronize)
    window.addEventListener('focus', synchronize)
    return () => {
      clearTimeout(timeout)
      document.removeEventListener('visibilitychange', synchronize)
      window.removeEventListener('pageshow', synchronize)
      window.removeEventListener('focus', synchronize)
    }
  }, [zone])
  return now
}
