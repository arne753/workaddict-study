import type { StudyActivity, StudyDay, StudyWindow } from './studyAnalytics'
import type { StudyPeriod } from './studyRange'
import { addDays, addMonths, differenceInCalendarDays, startOfDay } from './zoned'

export function elapsedStudyWindow(window: StudyWindow, now: number): StudyWindow {
  return { start: window.start, end: Math.max(window.start, Math.min(window.end, now)) }
}

export function comparableStudyWindows(window: StudyWindow, preset: StudyPeriod['preset'], now: number, zone: string) {
  const current = elapsedStudyWindow(window, now)
  if (preset === 'allTime' || current.end <= current.start) return { current, previous: [] }
  const monthStep = preset === 'thisYear' || preset === 'lastYear' ? 12
    : preset === 'thisMonth' || preset === 'lastMonth' ? 1 : 0
  const days = differenceInCalendarDays(window.end - 1, window.start, zone) + 1
  const localElapsedDays = differenceInCalendarDays(now, window.start, zone)
  const elapsedOnDay = now - startOfDay(now, zone).getTime()
  const full = current.end === window.end
  const move = (instant: number, step: number) => startOfDay(monthStep
    ? addMonths(instant, step * monthStep, zone) : addDays(instant, step * days, zone), zone).getTime()
  const previous = Array.from({ length: 4 }, (_, index): StudyWindow => {
    const start = move(window.start, -index - 1)
    const limit = monthStep ? move(window.start, -index) : move(window.end, -index - 1)
    if (full) return { start, end: limit }
    const targetDay = addDays(start, localElapsedDays, zone)
    const targetDayEnd = startOfDay(addDays(targetDay, 1, zone), zone).getTime()
    const localUntil = startOfDay(targetDay, zone).getTime() + elapsedOnDay
    return { start, end: Math.max(start, Math.min(limit, targetDayEnd, localUntil)) }
  })
  return { current, previous }
}

export type StudyResolution = 'day' | 'week' | 'month'

export function cumulativeStudy(
  window: StudyWindow, days: readonly StudyDay[], activity: StudyActivity, resolution: StudyResolution, zone: string,
  members: readonly string[] = [],
) {
  const series: (StudyWindow & { total: number; members: readonly number[] })[] = []
  let total = 0
  const memberTotals = members.map(() => 0)
  let dayIndex = 0
  for (let index = 0, start = window.start; start < window.end; index += 1) {
    const next = resolution === 'month' ? addMonths(window.start, index + 1, zone)
      : addDays(window.start, (index + 1) * (resolution === 'week' ? 7 : 1), zone)
    const end = Math.min(window.end, startOfDay(next, zone).getTime())
    if (!(end > start)) break
    for (; dayIndex < days.length; dayIndex += 1) {
      const frame = days[dayIndex]
      if (!frame || frame.start >= end) break
      const day = activity.days.get(frame.start)
      if (!day) continue
      total += day.ms
      members.forEach((login, memberIndex) => { memberTotals[memberIndex] = (memberTotals[memberIndex] ?? 0) + (day.members.get(login) ?? 0) })
    }
    series.push({ start, end, total, members: [...memberTotals] })
    start = end
  }
  return series
}
