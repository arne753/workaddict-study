import { useCallback, useMemo, useState } from 'react'
import { sessionKey } from '../../domain/intervals'
import { entryBounds, parseStudyPeriod, studyRange, type StudyPeriod } from '../../domain/studyRange'
import type { RunningTimer, TimeEntry } from '../../domain/types'
import { dateKey, fromDateKey } from '../../domain/zoned'
import { useSessionData } from '../auth/AuthContext'
import type { Session } from '../auth/session'

export function dashboardPeriodKey(session: Session, login: string) {
  const workspace = session.mode === 'github' ? [session.repo.toLowerCase(), session.branch] : ['demo']
  return `workaddict.dashboard-period:${JSON.stringify([...workspace, login.toLowerCase()])}`
}

function savedPeriod(key: string) {
  try {
    return parseStudyPeriod(localStorage.getItem(key))
  } catch {
    return { preset: 'today' } as const
  }
}

export function useDashboardPeriod() {
  const { session, user } = useSessionData()
  const key = dashboardPeriodKey(session, user.login)
  const [selection, setSelection] = useState(() => ({ key, period: savedPeriod(key) }))
  const period = selection.key === key ? selection.period : savedPeriod(key)
  const setPeriod = useCallback((period: StudyPeriod) => {
    setSelection({ key, period })
    try { localStorage.setItem(key, JSON.stringify(period)) } catch { return }
  }, [key])
  return [period, setPeriod] as const
}

export function useStudyRange(
  period: StudyPeriod,
  now: number,
  zone: string,
  entries: TimeEntry[] | undefined,
  timers: RunningTimer[] | undefined,
) {
  const todayKey = dateKey(now, zone)
  const today = useMemo(() => fromDateKey(todayKey, zone)!, [todayKey, zone])
  const completed = useMemo(() => new Set(entries?.map(sessionKey)), [entries])
  const isAllTime = period.preset === 'allTime'
  const bounds = useMemo(() => isAllTime ? entryBounds(entries ?? []) : undefined, [entries, isAllTime])
  const firstTimer = useMemo(() => {
    if (!isAllTime) return Infinity
    let first = Infinity
    for (const timer of timers ?? []) {
      if (timer.id === 'pending' || completed.has(sessionKey(timer))) continue
      const start = Date.parse(timer.start)
      if (Number.isFinite(start)) first = Math.min(first, start)
    }
    return first
  }, [completed, isAllTime, timers])
  const range = useMemo(() => studyRange(period, today, zone,
    bounds ? { ...bounds, first: Math.min(bounds.first, firstTimer) } : undefined,
  ), [period, today, zone, bounds, firstTimer])
  return { today, range, completed }
}
