import type { StudyWindow } from './studyAnalytics'
import type { RunningTimer, TimeEntry } from './types'
import type { WrappedAwardId } from './wrappedAwardIds'
import { addDays, addWeeks, atClockTime, dateKey, differenceInCalendarDays, fromWallClock, startOfDay, startOfWeek, wallClock } from './zoned'

export interface WrappedWeek extends StudyWindow {
  readonly key: string
  readonly number: number
  readonly year: number
}

export type WrappedViews = Readonly<Record<string, string | null>>

export interface WrappedOpeningProof {
  start: number
  end: number
  awardIds: readonly WrappedAwardId[]
}

export function wrappedOpeningProof(week: WrappedWeek, awardIds: readonly WrappedAwardId[]): WrappedOpeningProof {
  return { start: week.start, end: week.end, awardIds: [...awardIds].sort() }
}

export const WRAPPED_RECOVERY_WEEK_ID = '2026-W51'
export const FIRST_COMPLETED_SESSION_WEEK = '2026-W52'

export function usesCompletedWrappedSessions(weekId: string): boolean {
  return weekId >= FIRST_COMPLETED_SESSION_WEEK
}

const completedEntriesCache = new WeakMap<readonly TimeEntry[], Map<string, readonly TimeEntry[]>>()

export function completedWrappedEntries(entries: readonly TimeEntry[], zone: string): readonly TimeEntry[] {
  let cache = completedEntriesCache.get(entries)
  if (!cache) { cache = new Map(); completedEntriesCache.set(entries, cache) }
  const cached = cache.get(zone)
  if (cached) return cached
  let start = Infinity
  let end = -Infinity
  const contained = entries.filter((entry) => {
    const begins = Date.parse(entry.start)
    if (!Number.isFinite(begins)) return false
    if (begins < start || begins >= end) {
      const monday = startOfWeek(begins, zone)
      start = monday.getTime()
      end = startOfDay(addWeeks(monday, 1, zone), zone).getTime()
    }
    return Date.parse(entry.end) <= end
  })
  cache.set(zone, contained)
  return contained
}

export function wrappedTimerSignature(timers: readonly RunningTimer[], end: number) {
  return JSON.stringify(timers.filter((timer) => Date.parse(timer.start) < end)
    .map(({ login, id, start, projectId }) => JSON.stringify([login, id, start, projectId])).sort())
}

export function wrappedWeekId({ year, number }: Pick<WrappedWeek, 'year' | 'number'>): string {
  return `${year}-W${String(number).padStart(2, '0')}`
}

export function isWrappedWeekId(value: string): boolean {
  const parts = /^([1-9]\d{3})-W(0[1-9]|[1-4]\d|5[0-3])$/.exec(value)
  if (!parts) return false
  if (parts[2] !== '53') return true
  const year = Number(parts[1])
  return new Date(Date.UTC(year, 0, 1)).getUTCDay() === 4 || new Date(Date.UTC(year, 11, 31)).getUTCDay() === 4
}

export function wrappedWeekFromId(id: string, zone: string): WrappedWeek | null {
  if (!isWrappedWeekId(id)) return null
  const year = Number(id.slice(0, 4))
  const number = Number(id.slice(6))
  const first = startOfWeek(fromWallClock(year, 0, 4, 0, 0, zone), zone)
  const start = startOfDay(addWeeks(first, number - 1, zone), zone).getTime()
  const end = startOfDay(addWeeks(first, number, zone), zone).getTime()
  return { start, end, year, number, key: dateKey(start, zone) }
}

export function legacyWrappedWeekId(key: string): string | null {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(key)) return null
  const monday = new Date(`${key}T00:00:00.000Z`)
  if (monday.getUTCDay() !== 1 || monday.toISOString().slice(0, 10) !== key) return null
  return wrappedWeekId(completedStudyWeek(monday.getTime() + 7 * 24 * 60 * 60 * 1000, 'UTC'))
}

export function completedStudyWeek(now: number, zone: string, weeksBack = 0): WrappedWeek {
  const end = startOfDay(addWeeks(startOfWeek(now, zone), -weeksBack, zone), zone).getTime()
  const start = startOfDay(addWeeks(end, -1, zone), zone).getTime()
  const year = wallClock(addDays(start, 3, zone), zone).year
  const first = startOfWeek(fromWallClock(year, 0, 4, 0, 0, zone), zone)
  return { start, end, year, number: differenceInCalendarDays(start, first, zone) / 7 + 1, key: dateKey(start, zone) }
}

export function publishedStudyWeek(now: number, zone: string, weeksBack = 0): WrappedWeek {
  const monday = startOfWeek(now, zone)
  const beforeRelease = now < atClockTime(monday, 7, 0, zone).getTime()
  return completedStudyWeek(now, zone, weeksBack + Number(beforeRelease))
}

export function nextStudyWeekRelease(now: number, zone: string): number {
  const monday = startOfWeek(now, zone)
  const release = atClockTime(monday, 7, 0, zone).getTime()
  return now < release ? release : atClockTime(addWeeks(monday, 1, zone), 7, 0, zone).getTime()
}
