import { getZone } from '../timeZone'
import {
  addDays,
  atClockTime,
  dateKey,
  differenceInCalendarDays,
  format,
  fromDateKey,
  isSameDay,
  startOfDay,
  wallClock,
} from './zoned'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
export const MAX_ENTRY_MS = 24 * HOUR

export function durationMs(start: string | Date, end: string | Date): number {
  return new Date(end).getTime() - new Date(start).getTime()
}

export function isValidDuration(ms: number): boolean {
  return ms > 0 && ms <= MAX_ENTRY_MS
}

/** Parses "1:30", "1h 30m", "90m", "1.5" or "1,5" (hours) into milliseconds. Returns null if invalid. */
export function parseDuration(input: string): number | null {
  const s = input.trim().toLowerCase()
  if (!s) return null
  let m = /^(\d+):([0-5]?\d)$/.exec(s)
  if (m) return Number(m[1]) * HOUR + Number(m[2]) * MINUTE
  m = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m(?:in)?)?$/.exec(s)
  if (m && (m[1] || m[2])) return Number(m[1] ?? 0) * HOUR + Number(m[2] ?? 0) * MINUTE
  m = /^(\d+(?:[.,]\d+)?)$/.exec(s)
  if (m) return Math.round(Number(m[1]!.replace(',', '.')) * 60) * MINUTE
  return null
}

export type TimeFormat = '24h' | '12h'

/** Clock time of day in the zone: "14:30" (24h) or "2:30 PM" (12h). */
export function formatTime(d: Date | string | number, f: TimeFormat, zone = getZone()): string {
  return format(d, f === '12h' ? 'h:mm a' : 'HH:mm', {}, zone)
}

/**
 * Parses a typed clock time into hours and minutes, whatever the display format:
 * "14:30", "14.30", "1430", "9", "930", "2:30 pm", "2pm", "12 a.m.". Returns null if invalid.
 */
export function parseClockTime(input: string): { h: number; m: number } | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, '')
  const t = /^(\d{1,2})(?:[:.,h](\d{1,2})|(\d{2}))?(?:([ap])\.?(?:m\.?)?)?$/.exec(s)
  if (!t) return null
  let h = Number(t[1])
  const m = Number(t[2] ?? t[3] ?? 0)
  if (m > 59) return null
  if (t[4]) {
    if (h < 1 || h > 12) return null
    h = (h % 12) + (t[4] === 'p' ? 12 : 0)
  } else if (h > 23) return null
  return { h, m }
}

function parseDay(input: string, zone: string): Date | null {
  const day = fromDateKey(input, zone)
  return day && Number.isFinite(day.getTime()) && dateKey(day, zone) === input ? day : null
}

type ClockTime = NonNullable<ReturnType<typeof parseClockTime>>

function matchesClock(date: Date, clock: ClockTime, zone: string): boolean {
  const { hours, minutes } = wallClock(date, zone)
  return hours === clock.h && minutes === clock.m
}

function timeOnDay(day: Date, clock: ClockTime, zone: string): Date | null {
  const time = atClockTime(day, clock.h, clock.m, zone)
  return matchesClock(time, clock, zone) && isSameDay(time, day, zone) ? time : null
}

/**
 * Combines a date "yyyy-MM-dd" and a typed clock time (see `parseClockTime`) into the instant
 * the zone's clock shows then.
 */
export function localDateTime(date: string, time: string, zone = getZone()): Date | null {
  const day = parseDay(date, zone)
  const clock = parseClockTime(time)
  return day && clock ? timeOnDay(day, clock, zone) : null
}

export type ManualTimeInput = {
  date: string
  startTime: string
} & ({ endTime: string; duration?: undefined } | { duration: string; endTime?: undefined })

export interface EntrySpan {
  start: Date
  end: Date
}

export type ManualTimeError = 'invalidStart' | 'invalidEnd' | 'invalidDuration' | 'invalidDate'

export type ManualTimeResult =
  | ({ ok: true; overnight: boolean } & EntrySpan)
  | { ok: false; error: ManualTimeError }

function resolvedSpan(start: Date, end: Date, zone: string): ManualTimeResult {
  return { ok: true, start, end, overnight: !isSameDay(start, end, zone) }
}

/**
 * An earlier end clock time means the following day. Preserve exact instants for
 * unchanged clocks when editing (including seconds and repeated DST hours).
 */
export function resolveManualTimes(
  input: ManualTimeInput,
  zone = getZone(),
  original?: EntrySpan,
): ManualTimeResult {
  const day = parseDay(input.date, zone)
  if (!day) return { ok: false, error: 'invalidDate' }
  const startClock = parseClockTime(input.startTime)
  if (!startClock) return { ok: false, error: 'invalidStart' }
  const sameDate = original && isSameDay(day, original.start, zone)
  const start = sameDate && matchesClock(original.start, startClock, zone)
    ? original.start
    : timeOnDay(day, startClock, zone)
  if (!start) return { ok: false, error: 'invalidStart' }

  if (input.duration !== undefined) {
    const ms = parseDuration(input.duration)
    if (ms === null || !isValidDuration(ms)) return { ok: false, error: 'invalidDuration' }
    return resolvedSpan(start, new Date(start.getTime() + ms), zone)
  }

  const endClock = parseClockTime(input.endTime)
  if (!endClock) return { ok: false, error: 'invalidEnd' }
  if (sameDate && matchesClock(original.end, endClock, zone)) {
    if (start === original.start || isValidDuration(durationMs(start, original.end))) {
      return resolvedSpan(start, original.end, zone)
    }
  }
  const startMinute = startClock.h * 60 + startClock.m
  const endMinute = endClock.h * 60 + endClock.m
  const endDay = endMinute < startMinute ? addDays(day, 1, zone) : day
  const end = timeOnDay(endDay, endClock, zone)
  if (!end) return { ok: false, error: 'invalidEnd' }
  if (!isValidDuration(durationMs(start, end))) return { ok: false, error: 'invalidDuration' }
  return resolvedSpan(start, end, zone)
}

/** "1:05:09" — used by the live timer. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** "2:15" (hours:minutes) — used in lists and reports. */
export function formatHM(ms: number): string {
  const totalMin = Math.max(0, Math.round(ms / MINUTE))
  return `${Math.floor(totalMin / 60)}:${String(totalMin % 60).padStart(2, '0')}`
}

/** Decimal hours rounded to 2 places, e.g. 2.25. */
export function toHours(ms: number): number {
  return Math.round((ms / HOUR) * 100) / 100
}

export type InlineTimeField = 'start' | 'end' | 'duration'

/** `base` with its clock time in the zone replaced by a typed time (seconds cleared). */
function atLocalTime(base: Date, time: string, zone: string): Date | null {
  const t = parseClockTime(time)
  if (!t) return null
  return timeOnDay(base, t, zone)
}

export type TimerStartResult =
  { ok: true; start: Date } | { ok: false; error: 'invalidStart' | 'startInFuture' }

/**
 * Resolves a newly typed start for a running timer: that time today, or the previous day when
 * it is later than now and the timer already started before today (a timer running past midnight).
 */
export function resolveTimerStart(
  current: Date,
  input: string,
  now: Date,
  zone = getZone(),
): TimerStartResult {
  const start = atLocalTime(now, input, zone)
  if (!start) return { ok: false, error: 'invalidStart' }
  if (start.getTime() <= now.getTime()) return { ok: true, start }
  if (current.getTime() >= startOfDay(now, zone).getTime()) {
    return { ok: false, error: 'startInFuture' }
  }
  return { ok: true, start: addDays(start, -1, zone) }
}

/**
 * A duration edit keeps the exact start. A clock edit keeps the other clock reading,
 * rolling the end over midnight when needed.
 */
export function applyInlineTime(
  start: Date,
  end: Date,
  field: InlineTimeField,
  input: string,
  zone = getZone(),
): ManualTimeResult {
  return resolveManualTimes(
    {
      date: dateKey(start, zone),
      startTime: field === 'start' ? input : formatTime(start, '24h', zone),
      ...(field === 'duration'
        ? { duration: input }
        : { endTime: field === 'end' ? input : formatTime(end, '24h', zone) }),
    },
    zone,
    { start, end },
  )
}

/**
 * Moves an entry to another day ("yyyy-MM-dd"), keeping its clock times: start and end move by
 * the same number of calendar days, so an entry that ends the next day still does.
 */
export function moveToDate(
  start: Date,
  end: Date,
  date: string,
  zone = getZone(),
): ManualTimeResult {
  const day = parseDay(date, zone)
  if (!day) return { ok: false, error: 'invalidDate' }
  const days = differenceInCalendarDays(day, start, zone)
  const nextStart = addDays(start, days, zone)
  const nextEnd = addDays(end, days, zone)
  const startClock = wallClock(start, zone)
  const endClock = wallClock(end, zone)
  if (!matchesClock(nextStart, { h: startClock.hours, m: startClock.minutes }, zone)) {
    return { ok: false, error: 'invalidStart' }
  }
  if (!matchesClock(nextEnd, { h: endClock.hours, m: endClock.minutes }, zone)) {
    return { ok: false, error: 'invalidEnd' }
  }
  if (!isValidDuration(durationMs(nextStart, nextEnd)))
    return { ok: false, error: 'invalidDuration' }
  return {
    ok: true,
    start: nextStart,
    end: nextEnd,
    overnight: !isSameDay(nextStart, nextEnd, zone),
  }
}
