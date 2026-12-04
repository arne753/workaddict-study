import { addDays, startOfDay } from './zoned'
import { durationMs } from './time'
import { overlapMs, sessionKey } from './intervals'
import type { DateRange, Member, RunningTimer, TimeEntry } from './types'

const HOUR = 3_600_000
/** A timer running longer than this (or since before today) is probably forgotten. */
export const TOO_LONG_MS = 10 * HOUR
/** Suggested length of a forgotten timer when someone else stops it. */
export const SUGGESTED_DAY_MS = 8 * HOUR

export function isRunningTooLong(start: string | Date, now: Date): boolean {
  const s = new Date(start)
  return durationMs(s, now) > TOO_LONG_MS || s.getTime() < startOfDay(now).getTime()
}

/** Default end when stopping another member's timer: now, or start + 8h for a forgotten timer. */
export function suggestedStopEnd(start: string | Date, now: Date): Date {
  if (!isRunningTooLong(start, now)) return now
  return new Date(Math.min(new Date(start).getTime() + SUGGESTED_DAY_MS, now.getTime()))
}

export interface TeamRow {
  member: Member
  timer: RunningTimer | null
  /** Elapsed time of the running timer, 0 when idle. */
  elapsedMs: number
  /** Tracked time falling inside today's local day. */
  todayMs: number
  periodMs: number
  latest: TimeEntry | null
  /** End of the latest recorded entry, if any. */
  lastEnd: string | null
  tooLong: boolean
}

export function teamHistory(entries: TimeEntry[], dayStart: number, dayEnd: number, range?: DateRange) {
  const from = range?.from.getTime() ?? dayStart
  const until = range ? range.to.getTime() + 1 : dayEnd
  const persisted = new Set<string>()
  const members = new Map<string, { todayMs: number; periodMs: number; latest: TimeEntry | null }>()
  for (const entry of entries) {
    persisted.add(sessionKey(entry))
    const activity = members.get(entry.login) ?? { todayMs: 0, periodMs: 0, latest: null }
    const start = Date.parse(entry.start)
    const end = Date.parse(entry.end)
    activity.todayMs += overlapMs(start, end, dayStart, dayEnd)
    activity.periodMs += overlapMs(start, end, from, until)
    if (!activity.latest || end > Date.parse(activity.latest.end)) activity.latest = entry
    members.set(entry.login, activity)
  }
  return { from, until, persisted, members }
}

export function buildTeamRows(input: {
  members: Member[]
  timers: RunningTimer[]
  entries: TimeEntry[]
  me?: string
  now: Date
  range?: DateRange
  history?: ReturnType<typeof teamHistory>
}): TeamRow[] {
  const { members, timers, entries, me, now, range } = input
  const dayStart = startOfDay(now).getTime()
  const dayEnd = addDays(dayStart, 1).getTime()
  const history = input.history ?? teamHistory(entries, dayStart, dayEnd, range)
  const { persisted, from, until } = history
  const active = timers.filter((timer) => timer.id !== 'pending' && !persisted.has(sessionKey(timer)))
  const timerByLogin = new Map(active.map((timer) => [timer.login, timer]))

  const logins = new Map(members.map((m) => [m.login, m]))
  for (const t of active)
    if (!logins.has(t.login)) logins.set(t.login, { login: t.login, avatarUrl: null })

  const rows: TeamRow[] = []
  for (const member of logins.values()) {
    if (member.login === me) continue
    const activity = history.members.get(member.login)
    const timer = timerByLogin.get(member.login) ?? null
    const elapsedMs = timer ? Math.max(0, durationMs(timer.start, now)) : 0
    const timerStart = timer ? Date.parse(timer.start) : now.getTime()
    rows.push({
      member,
      timer,
      elapsedMs,
      todayMs: (activity?.todayMs ?? 0) + overlapMs(timerStart, now.getTime(), dayStart, dayEnd),
      periodMs: (activity?.periodMs ?? 0) + overlapMs(timerStart, now.getTime(), from, until),
      latest: activity?.latest ?? null,
      lastEnd: activity?.latest?.end ?? null,
      tooLong: timer ? isRunningTooLong(timer.start, now) : false,
    })
  }

  return rows.sort((a, b) => {
    if (a.timer && b.timer) return b.elapsedMs - a.elapsedMs
    if (a.timer) return -1
    if (b.timer) return 1
    if (a.lastEnd && b.lastEnd) return Date.parse(b.lastEnd) - Date.parse(a.lastEnd)
    if (a.lastEnd) return -1
    if (b.lastEnd) return 1
    return a.member.login.localeCompare(b.member.login)
  })
}
