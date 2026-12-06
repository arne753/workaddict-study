import { tzOffset } from '@date-fns/tz'
import type { TimeEntry } from '../../domain/types'
import { getZone } from '../../timeZone'
import {
  addDays,
  addMonths,
  addWeeks,
  endOfMonth,
  startOfDay,
  startOfMonth,
  startOfWeek,
  wallClock,
} from '../../domain/zoned'

export const CALENDAR_VIEWS = ['day', 'week', 'month'] as const
export type CalendarView = (typeof CALENDAR_VIEWS)[number]

export function stepCalendar(
  date: Date,
  view: CalendarView,
  direction: number,
  zone?: string,
): Date {
  if (view === 'day') return addDays(date, direction, zone)
  if (view === 'week') return addWeeks(date, direction, zone)
  return addMonths(startOfMonth(date, zone), direction, zone)
}

interface CalendarBlock {
  entry: TimeEntry
  start: number
  end: number
}

export interface CalendarDay {
  start: Date
  inMonth: boolean
  totalMs: number
  blocks: CalendarBlock[]
}

export const CALENDAR_MINUTES = 24 * 60
const MINUTE_MS = 60_000

export interface TimedBlock extends CalendarBlock {
  minute: number
  minutes: number
  lane: number
  lanes: number
}

function offsetTransition(start: number, end: number, zone: string): number | null {
  const offset = tzOffset(zone, new Date(start))
  let low = start
  let high = end - 1
  if (tzOffset(zone, new Date(high)) === offset) return null
  while (high - low > 1) {
    const midpoint = Math.floor((high + low) / 2)
    if (tzOffset(zone, new Date(midpoint)) === offset) low = midpoint
    else high = midpoint
  }
  return high
}

export function dayTimeline(day: CalendarDay, zone = getZone()) {
  const until = startOfDay(addDays(day.start, 1, zone), zone)
  const clockChange = until.getTime() - day.start.getTime() !== CALENDAR_MINUTES * MINUTE_MS
  const transition = clockChange
    ? offsetTransition(day.start.getTime(), until.getTime(), zone)
    : null
  const blocks: TimedBlock[] = day.blocks
    .flatMap(({ entry, start, end }) => {
      const points =
        transition !== null && start < transition && transition < end
          ? [start, transition, end]
          : [start, end]
      return points.slice(1).map((partEnd, index) => {
        const partStart = points[index]!
        const { hours, minutes, seconds } = wallClock(partStart, zone)
        return {
          entry,
          start: partStart,
          end: partEnd,
          minute: hours * 60 + minutes + seconds / 60 + (partStart % 1000) / MINUTE_MS,
          minutes: (partEnd - partStart) / MINUTE_MS,
          lane: 0,
          lanes: 1,
        }
      })
    })
    .sort((a, b) => a.minute - b.minute || a.start - b.start || b.minutes - a.minutes)

  let cluster: TimedBlock[] = []
  let ends: number[] = []
  let clusterEnd = 0
  const finish = () => {
    for (const block of cluster) block.lanes = ends.length
    cluster = []
    ends = []
  }
  for (const block of blocks) {
    if (block.minute >= clusterEnd) finish()
    const lane = ends.findIndex((end) => end <= block.minute + 1e-8)
    block.lane = lane < 0 ? ends.length : lane
    const end = block.minute + block.minutes
    ends[block.lane] = end
    clusterEnd = Math.max(clusterEnd, end)
    cluster.push(block)
  }
  finish()
  return { blocks, clockChange }
}

export function calendarWindow(date: Date, view: CalendarView, zone?: string) {
  const first =
    view === 'day'
      ? startOfDay(date, zone)
      : startOfWeek(view === 'month' ? startOfMonth(date, zone) : date, zone)
  const until =
    view === 'month'
      ? startOfDay(addWeeks(startOfWeek(endOfMonth(date, zone), zone), 1, zone), zone)
      : startOfDay(addDays(first, view === 'day' ? 1 : 7, zone), zone)
  return { first, until }
}

export function calendarDays(
  date: Date,
  view: CalendarView,
  entries: TimeEntry[],
  zone?: string,
): CalendarDay[] {
  const { first, until } = calendarWindow(date, view, zone)
  const nextDay = (day: Date) => startOfDay(addDays(day, 1, zone), zone)
  const days = new Map<number, CalendarDay>()
  const monthStart = startOfMonth(date, zone)
  const monthEnd = endOfMonth(date, zone)
  for (let day = first; day < until; day = nextDay(day)) {
    days.set(day.getTime(), {
      start: day,
      inMonth: day >= monthStart && day <= monthEnd,
      totalMs: 0,
      blocks: [],
    })
  }
  for (const entry of entries) {
    const start = Math.max(Date.parse(entry.start), first.getTime())
    const end = Math.min(Date.parse(entry.end), until.getTime())
    if (!(end > start)) continue
    for (let day = startOfDay(start, zone); day.getTime() < end; day = nextDay(day)) {
      const column = days.get(day.getTime())
      if (!column) continue
      const block = {
        entry,
        start: Math.max(start, day.getTime()),
        end: Math.min(end, nextDay(day).getTime()),
      }
      column.blocks.push(block)
      column.totalMs += block.end - block.start
    }
  }
  for (const day of days.values())
    day.blocks.sort((first, second) => first.start - second.start || first.end - second.end)
  return [...days.values()]
}
