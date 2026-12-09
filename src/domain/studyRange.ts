import { rangeFromDateKeys } from './intervals'
import type { DateRange, TimeEntry } from './types'
import {
  addDays, addMonths, addWeeks, dateKey, endOfDay, endOfMonth, endOfWeek, endOfYear,
  startOfDay, startOfMonth, startOfWeek, startOfYear,
} from './zoned'

export const RANGE_PRESETS = [
  'today', 'yesterday', 'thisWeek', 'lastWeek', 'lastTwoWeeks', 'thisMonth', 'lastMonth',
  'thisYear', 'lastYear', 'allTime',
] as const

export type RangePreset = (typeof RANGE_PRESETS)[number]
export type DatePreset = Exclude<RangePreset, 'allTime'>
export type DateKeys = { from: string; to: string }
export type StudyPeriod = { preset: RangePreset } | { preset: 'custom'; custom: DateKeys }

export function presetRange(preset: DatePreset, now = new Date(), zone?: string): DateRange {
  switch (preset) {
    case 'today':
      return { from: startOfDay(now, zone), to: endOfDay(now, zone) }
    case 'yesterday':
      return presetRange('today', addDays(now, -1, zone), zone)
    case 'thisWeek':
      return { from: startOfWeek(now, zone), to: endOfWeek(now, zone) }
    case 'lastWeek':
      return presetRange('thisWeek', addWeeks(now, -1, zone), zone)
    case 'lastTwoWeeks':
      return { from: startOfDay(addDays(now, -13, zone), zone), to: endOfDay(now, zone) }
    case 'thisMonth':
      return { from: startOfMonth(now, zone), to: endOfMonth(now, zone) }
    case 'lastMonth':
      return presetRange('thisMonth', addMonths(now, -1, zone), zone)
    case 'thisYear':
      return { from: startOfYear(now, zone), to: endOfYear(now, zone) }
    case 'lastYear':
      return presetRange('thisYear', addDays(startOfYear(now, zone), -1, zone), zone)
  }
}

export function entryBounds(entries: readonly Pick<TimeEntry, 'start' | 'end'>[]) {
  let first = Infinity
  let last = -Infinity
  for (const entry of entries) {
    const start = Date.parse(entry.start)
    const end = Date.parse(entry.end)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue
    first = Math.min(first, start)
    last = Math.max(last, end - 1)
  }
  return { first, last }
}

export function studyRange(
  period: StudyPeriod,
  today: Date,
  zone?: string,
  bounds?: ReturnType<typeof entryBounds>,
): DateRange {
  if (period.preset === 'custom') {
    return rangeFromDateKeys(period.custom.from, period.custom.to, zone) ?? presetRange('today', today, zone)
  }
  if (period.preset !== 'allTime') return presetRange(period.preset, today, zone)
  const now = today.getTime()
  return {
    from: startOfDay(Math.min(now, bounds?.first ?? Infinity), zone),
    to: endOfDay(Math.max(now, bounds?.last ?? -Infinity), zone),
  }
}

export function allTimeRange(entries: TimeEntry[], now = new Date(), zone?: string): DateRange {
  return studyRange({ preset: 'allTime' }, now, zone, entryBounds(entries))
}

export function rangeKeys(range: DateRange, zone?: string): DateKeys {
  return { from: dateKey(range.from, zone), to: dateKey(range.to, zone) }
}

export function periodForDates(custom: DateKeys, today: Date, zone?: string): StudyPeriod {
  for (const preset of RANGE_PRESETS) {
    if (preset === 'allTime') continue
    const keys = rangeKeys(presetRange(preset, today, zone), zone)
    if (keys.from === custom.from && keys.to === custom.to) return { preset }
  }
  return { preset: 'custom', custom }
}

export function isRangePreset(value: unknown): value is RangePreset {
  return RANGE_PRESETS.some((preset) => preset === value)
}

export function parseStudyPeriod(raw: string | null): StudyPeriod {
  const fallback = { preset: 'today' } as const
  try {
    const value = JSON.parse(raw ?? 'null')
    if (isRangePreset(value?.preset)) return { preset: value.preset }
    if (value?.preset === 'custom' && typeof value.custom?.from === 'string' &&
        typeof value.custom?.to === 'string' && rangeFromDateKeys(value.custom.from, value.custom.to, 'UTC')) {
      return { preset: 'custom', custom: { from: value.custom.from, to: value.custom.to } }
    }
  } catch {
    return fallback
  }
  return fallback
}
