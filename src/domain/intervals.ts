import type { DateRange, RunningTimer, TimeEntry } from './types'
import { dateKey, endOfDay, fromDateKey } from './zoned'

export function rangeFromDateKeys(from: string, to: string, zone?: string): DateRange | null {
  const first = fromDateKey(from, zone)
  const last = fromDateKey(to, zone)
  if (
    !first ||
    !last ||
    dateKey(first, zone) !== from ||
    dateKey(last, zone) !== to ||
    first > last
  )
    return null
  return { from: first, to: endOfDay(last, zone) }
}

export function overlapMs(start: number, end: number, from: number, until: number) {
  return Math.max(0, Math.min(end, until) - Math.max(start, from))
}

export function clipEntries(entries: TimeEntry[], range: DateRange): TimeEntry[] {
  const from = range.from.getTime()
  const until = range.to.getTime() + 1
  return entries.flatMap((entry) => {
    const start = Date.parse(entry.start)
    const end = Date.parse(entry.end)
    if (!overlapMs(start, end, from, until)) return []
    if (start >= from && end <= until) return [entry]
    return [
      {
        ...entry,
        start: new Date(Math.max(start, from)).toISOString(),
        end: new Date(Math.min(end, until)).toISOString(),
      },
    ]
  })
}

export function sessionKey(session: Pick<TimeEntry, 'login' | 'id'>) {
  return `${session.login}/${session.id}`
}

export function activeTimers(timers: RunningTimer[], completed: ReadonlySet<string>, now: number) {
  const seen = new Set<string>()
  return timers.filter((timer) => {
    const key = sessionKey(timer)
    if (timer.id === 'pending' || completed.has(key) || seen.has(key) || !(Date.parse(timer.start) <= now)) return false
    seen.add(key)
    return true
  })
}

export function runningEntries(timers: RunningTimer[], completed: ReadonlySet<string>, now: number): TimeEntry[] {
  const end = new Date(now).toISOString()
  return activeTimers(timers, completed, now).map((timer) => ({
    ...timer, end, createdAt: timer.start, updatedAt: end,
  }))
}

export function withActiveEntries(
  entries: TimeEntry[],
  timers: RunningTimer[],
  now: number,
): TimeEntry[] {
  const persisted = new Set(entries.map(sessionKey))
  return [...entries, ...runningEntries(timers, persisted, now).filter((entry) => Date.parse(entry.start) < now)]
}
