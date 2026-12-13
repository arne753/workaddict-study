import type { StudyWindow } from './studyAnalytics'
import { addDays, addWeeks, atClockTime, dateKey, differenceInCalendarDays, fromWallClock, startOfDay, startOfWeek, wallClock } from './zoned'

export interface WrappedWeek extends StudyWindow {
  readonly key: string
  readonly number: number
  readonly year: number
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
