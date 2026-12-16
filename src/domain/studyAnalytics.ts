import { tzOffset } from '@date-fns/tz'
import { sessionKey } from './intervals'
import type { DateRange, RunningTimer, TimeEntry } from './types'
import { addDays, offsetTransition, startOfDay, wallClock } from './zoned'

export const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

export interface StudyWindow {
  readonly start: number
  readonly end: number
}

export interface StudySession extends StudyWindow {
  readonly login: string
  readonly projectId: string | null
  readonly running: boolean
  readonly description?: string
}

interface StudySnapshot {
  readonly sessions: readonly StudySession[]
  readonly completedKeys: ReadonlySet<string>
}

export interface StudyScope {
  members?: ReadonlySet<string>
  projects?: ReadonlySet<string | null>
}

const snapshots = new WeakMap<readonly TimeEntry[], StudySnapshot>()
const scopedSnapshots = new WeakMap<StudySnapshot, WeakMap<StudyScope, readonly StudySession[]>>()

export function studySnapshot(entries: readonly TimeEntry[]): StudySnapshot {
  const cached = snapshots.get(entries)
  if (cached) return cached
  const sessions: StudySession[] = []
  const completedKeys = new Set<string>()
  const zeroLengthKeys = new Set<string>()
  for (const entry of entries) {
    const start = Date.parse(entry.start)
    const end = Date.parse(entry.end)
    const key = sessionKey(entry)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || completedKeys.has(key)) continue
    if (end === start) {
      zeroLengthKeys.add(key)
      continue
    }
    completedKeys.add(key)
    sessions.push({ login: entry.login, projectId: entry.projectId, start, end, running: false, description: entry.description })
  }
  for (const key of zeroLengthKeys) completedKeys.add(key)
  const snapshot = { completedKeys, sessions }
  snapshots.set(entries, snapshot)
  return snapshot
}

export function studyTimers(snapshot: StudySnapshot, timers: readonly RunningTimer[], now: number): StudySession[] {
  const seen = new Set<string>()
  const sessions: StudySession[] = []
  for (const timer of timers) {
    const key = sessionKey(timer)
    const start = Date.parse(timer.start)
    if (timer.id === 'pending' || snapshot.completedKeys.has(key) || seen.has(key) || !(start < now)) continue
    seen.add(key)
    sessions.push({ login: timer.login, projectId: timer.projectId, start, end: now, running: true })
  }
  return sessions
}

export function inStudyScope(entry: Pick<TimeEntry, 'login' | 'projectId'>, scope: StudyScope) {
  return (!scope.members || scope.members.has(entry.login)) && (!scope.projects || scope.projects.has(entry.projectId))
}

export function scopedStudySessions(snapshot: StudySnapshot, scope: StudyScope) {
  if (!scope.members && !scope.projects) return snapshot.sessions
  let scopes = scopedSnapshots.get(snapshot)
  if (!scopes) {
    scopes = new WeakMap()
    scopedSnapshots.set(snapshot, scopes)
  }
  const cached = scopes.get(scope)
  if (cached) return cached
  const result = snapshot.sessions.filter((session) => inStudyScope(session, scope))
  scopes.set(scope, result)
  return result
}

export function studyWindow(range: DateRange): StudyWindow {
  return { start: range.from.getTime(), end: range.to.getTime() + 1 }
}

export interface StudyDay extends StudyWindow {
  readonly key: string
  readonly year: number
  readonly month: number
  readonly date: number
  readonly weekday: number
}

const dayCache = new Map<string, StudyDay>()
const hourCache = new WeakMap<StudyDay, readonly (StudyWindow & { hour: number })[]>()

function studyDay(start: number, zone: string): StudyDay {
  const cacheKey = `${zone}/${start}`
  const cached = dayCache.get(cacheKey)
  if (cached) return cached
  const end = startOfDay(addDays(start, 1, zone), zone).getTime()
  const { year, month, day } = wallClock(start, zone)
  const key = `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  const weekday = (new Date(Date.UTC(year, month, day)).getUTCDay() + 6) % 7
  const result = { key, start, end, year, month, date: day, weekday }
  if (dayCache.size >= 4096) dayCache.delete(dayCache.keys().next().value!)
  dayCache.set(cacheKey, result)
  return result
}

export function studyDays(window: StudyWindow, zone: string): StudyDay[] {
  const days: StudyDay[] = []
  if (!(window.start < window.end)) return days
  for (let cursor = startOfDay(window.start, zone).getTime(); cursor < window.end;) {
    const day = studyDay(cursor, zone)
    if (!(day.end > cursor)) break
    days.push(day)
    cursor = day.end
  }
  return days
}

function studyHours(day: StudyDay, zone: string) {
  const cached = hourCache.get(day)
  if (cached) return cached
  const transition = day.end - day.start === DAY_MS ? null : offsetTransition(day.start, day.end, zone)
  const hours: (StudyWindow & { hour: number })[] = []
  let start = day.start
  for (const until of transition === null ? [day.end] : [transition, day.end]) {
    const offset = tzOffset(zone, new Date(start)) * 60_000
    while (start < until) {
      const localHour = Math.floor((start + offset) / HOUR_MS)
      const end = Math.min(until, (localHour + 1) * HOUR_MS - offset)
      hours.push({ start, end, hour: (localHour % 24 + 24) % 24 })
      start = end
    }
  }
  hourCache.set(day, hours)
  return hours
}

export interface StudyDayActivity {
  readonly ms: number
  readonly count: number
  readonly projects: ReadonlyMap<string | null, number>
  readonly members: ReadonlyMap<string, number>
}

export interface StudyProjectActivity {
  readonly ms: number
  readonly count: number
  readonly lengths: readonly number[]
  readonly days: ReadonlySet<number>
  readonly last: number | null
}

export interface StudyActivity {
  readonly ms: number
  readonly count: number
  readonly lengths: readonly number[]
  readonly hours: readonly number[]
  readonly days: ReadonlyMap<number, StudyDayActivity>
  readonly projects: ReadonlyMap<string | null, StudyProjectActivity>
  readonly members: ReadonlyMap<string, number>
}

function add<Key>(map: Map<Key, number>, key: Key, value: number) {
  map.set(key, (map.get(key) ?? 0) + value)
}

function mergeMap<Key>(first: ReadonlyMap<Key, number>, second: ReadonlyMap<Key, number>) {
  const merged = new Map(first)
  for (const [key, value] of second) add(merged, key, value)
  return merged
}

export function firstOverlappingWindow(windows: readonly StudyWindow[], start: number) {
  let low = 0
  let high = windows.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (windows[middle]!.end <= start) low = middle + 1
    else high = middle
  }
  return low
}

interface StudyMeasurementOptions {
  hourly?: boolean
  asOf?: number
}

export function measureStudy(
  sessions: readonly StudySession[], window: StudyWindow, calendar: readonly StudyDay[], zone: string,
  { hourly = true, asOf = Infinity }: StudyMeasurementOptions = {},
): StudyActivity {
  let ms = 0
  let count = 0
  const lengths: number[] = []
  const hours: number[] = Array(168).fill(0)
  const days = new Map<number, { ms: number; count: number; projects: Map<string | null, number>; members: Map<string, number> }>()
  const projects = new Map<string | null, { ms: number; count: number; lengths: number[]; days: Set<number>; last: number | null }>()
  const members = new Map<string, number>()
  for (const session of sessions) {
    const start = Math.max(session.start, window.start)
    const end = Math.min(session.end, window.end)
    if (!(start < end)) continue
    const duration = end - start
    ms += duration
    count += 1
    const completed = !session.running && session.end <= asOf
    if (completed) lengths.push(duration)
    add(members, session.login, duration)
    let project = projects.get(session.projectId)
    if (!project) {
      project = { ms: 0, count: 0, lengths: [], days: new Set(), last: null }
      projects.set(session.projectId, project)
    }
    project.ms += duration
    project.count += 1
    if (completed) project.lengths.push(duration)
    if (start < asOf) project.last = Math.max(project.last ?? -Infinity, Math.min(end, asOf) - 1)
    for (let index = firstOverlappingWindow(calendar, start); index < calendar.length; index += 1) {
      const frame = calendar[index]
      if (!frame || frame.start >= end) break
      const from = Math.max(start, frame.start)
      const until = Math.min(end, frame.end)
      const portion = until - from
      let day = days.get(frame.start)
      if (!day) {
        day = { ms: 0, count: 0, projects: new Map(), members: new Map() }
        days.set(frame.start, day)
      }
      day.ms += portion
      day.count += 1
      add(day.projects, session.projectId, portion)
      add(day.members, session.login, portion)
      project.days.add(frame.start)
      if (!hourly) continue
      for (const hour of studyHours(frame, zone)) {
        const overlap = Math.min(until, hour.end) - Math.max(from, hour.start)
        const hourIndex = frame.weekday * 24 + hour.hour
        if (overlap > 0) hours[hourIndex] = (hours[hourIndex] ?? 0) + overlap
      }
    }
  }
  return { ms, count, lengths, hours, days, projects, members }
}

export function studyTotal(sessions: readonly StudySession[], window: StudyWindow) {
  let total = 0
  for (const session of sessions) {
    const ms = Math.min(session.end, window.end) - Math.max(session.start, window.start)
    if (ms > 0) total += ms
  }
  return total
}

export function combineStudy(base: StudyActivity, live: StudyActivity): StudyActivity {
  if (!live.count) return base
  const days = new Map(base.days)
  for (const [key, addition] of live.days) {
    const original = days.get(key)
    days.set(key, original ? { ms: original.ms + addition.ms, count: original.count + addition.count,
      projects: mergeMap(original.projects, addition.projects), members: mergeMap(original.members, addition.members) } : addition)
  }
  const projects = new Map(base.projects)
  for (const [key, addition] of live.projects) {
    const original = projects.get(key)
    const last = Math.max(original?.last ?? -Infinity, addition.last ?? -Infinity)
    projects.set(key, original ? { ms: original.ms + addition.ms, count: original.count + addition.count,
      lengths: addition.lengths.length ? [...original.lengths, ...addition.lengths] : original.lengths,
      days: new Set([...original.days, ...addition.days]),
      last: Number.isFinite(last) ? last : null } : addition)
  }
  return { ms: base.ms + live.ms, count: base.count + live.count,
    lengths: live.lengths.length ? [...base.lengths, ...live.lengths] : base.lengths,
    hours: base.hours.map((ms, index) => ms + (live.hours[index] ?? 0)), days, projects, members: mergeMap(base.members, live.members) }
}

export function sessionMeasures(lengths: readonly number[]) {
  const sorted = [...lengths].sort((first, second) => first - second)
  const count = sorted.length
  const midpoint = Math.floor(count / 2)
  return {
    average: count ? sorted.reduce((sum, duration) => sum + duration, 0) / count : 0,
    median: count ? (sorted[midpoint]! + sorted[Math.floor((count - 1) / 2)]!) / 2 : 0,
    longest: sorted.at(-1) ?? 0,
  }
}

export function studyHistogram(lengths: readonly number[]) {
  const limits = [0.25, 0.5, 1, 2, 3, 4, Infinity]
  const buckets = limits.map(() => ({ ms: 0, count: 0 }))
  for (const duration of lengths) {
    const bucket = buckets[limits.findIndex((limit) => duration < limit * HOUR_MS)]
    if (!bucket) continue
    bucket.ms += duration
    bucket.count += 1
  }
  return buckets
}

export function studyConsistency(days: readonly StudyDay[], activity: StudyActivity, now: number) {
  let active = 0
  let missed = 0
  let longest = 0
  let ending = 0
  let ms = 0
  let eligible = 0
  const weekdays = Array.from({ length: 7 }, () => ({ ms: 0, active: 0, eligible: 0 }))
  for (const day of days) {
    if (day.start >= now) break
    const duration = activity.days.get(day.start)?.ms ?? 0
    const weekday = weekdays[day.weekday]!
    eligible += 1
    weekday.eligible += 1
    if (duration > 0) {
      ms += duration
      active += 1
      weekday.active += 1
      weekday.ms += duration
      ending += 1
      longest = Math.max(longest, ending)
    } else if (day.end <= now) {
      missed += 1
      ending = 0
    }
  }
  return { active, eligible, missed, ms, longest, ending, weekdays }
}
