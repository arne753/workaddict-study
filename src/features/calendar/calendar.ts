import type { TimeEntry } from '../../domain/types'
import {
  addDays,
  addMonths,
  addWeeks,
  endOfMonth,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from '../../domain/zoned'

export const CALENDAR_VIEWS = ['day', 'week', 'month'] as const
export type CalendarView = (typeof CALENDAR_VIEWS)[number]

export function stepCalendar(date: Date, view: CalendarView, direction: number): Date {
  if (view === 'day') return addDays(date, direction)
  if (view === 'week') return addWeeks(date, direction)
  return addMonths(startOfMonth(date), direction)
}

interface CalendarBlock {
  entry: TimeEntry
  start: number
  end: number
}

interface CalendarDay {
  start: Date
  inMonth: boolean
  blocks: CalendarBlock[]
}

export function calendarDays(
  date: Date,
  view: CalendarView,
  entries: TimeEntry[],
  zone?: string,
): CalendarDay[] {
  const first =
    view === 'day'
      ? startOfDay(date, zone)
      : startOfWeek(view === 'month' ? startOfMonth(date, zone) : date, zone)
  const until =
    view === 'month'
      ? addWeeks(startOfWeek(endOfMonth(date, zone), zone), 1, zone)
      : addDays(first, view === 'day' ? 1 : 7, zone)
  const days = new Map<number, CalendarDay>()
  const monthStart = startOfMonth(date, zone)
  const monthEnd = endOfMonth(date, zone)
  for (let day = first; day < until; day = addDays(day, 1, zone)) {
    days.set(day.getTime(), {
      start: day,
      inMonth: day >= monthStart && day <= monthEnd,
      blocks: [],
    })
  }
  for (const entry of entries) {
    const start = Math.max(Date.parse(entry.start), first.getTime())
    const end = Math.min(Date.parse(entry.end), until.getTime())
    if (!(end > start)) continue
    for (let day = startOfDay(start, zone); day.getTime() < end; day = addDays(day, 1, zone)) {
      days.get(day.getTime())?.blocks.push({
        entry,
        start: Math.max(start, day.getTime()),
        end: Math.min(end, addDays(day, 1, zone).getTime()),
      })
    }
  }
  for (const day of days.values())
    day.blocks.sort((first, second) => first.start - second.start || first.end - second.end)
  return [...days.values()]
}
