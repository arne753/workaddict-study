import { startOfDay } from './zoned'
import { durationMs } from './time'
import { activeTimers, overlapMs, sessionKey } from './intervals'
import { presetRange } from './studyRange'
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
  periodMs: number
  projectMs: ReadonlyMap<string | null, number>
  latest: TimeEntry | null
  /** End of the latest recorded entry, if any. */
  lastEnd: string | null
  tooLong: boolean
}

const emptyProjectTimes: TeamRow['projectMs'] = new Map()

interface MemberHistory {
  periodMs: number
  projectMs: Map<string | null, number>
  previous: TimeEntry | null
  recent: { end: number; entry: TimeEntry }[]
}

export function teamHistory(entries: TimeEntry[], range: DateRange, today: Date) {
  const from = range.from.getTime()
  const until = range.to.getTime() + 1
  const dayStart = today.getTime()
  const persisted = new Set<string>()
  const members = new Map<string, MemberHistory>()
  for (const entry of entries) {
    const start = Date.parse(entry.start)
    const end = Date.parse(entry.end)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue
    persisted.add(sessionKey(entry))
    const activity: MemberHistory = members.get(entry.login) ?? { periodMs: 0, projectMs: new Map(), previous: null, recent: [] }
    const elapsed = overlapMs(start, end, from, until)
    if (elapsed > 0) {
      activity.periodMs += elapsed
      activity.projectMs.set(entry.projectId, (activity.projectMs.get(entry.projectId) ?? 0) + elapsed)
    }
    if (end > dayStart) activity.recent.push({ end, entry })
    else if (!activity.previous || end > Date.parse(activity.previous.end)) activity.previous = entry
    members.set(entry.login, activity)
  }
  for (const { recent } of members.values()) recent.sort((first, second) => second.end - first.end)
  return { persisted, members, from, until }
}

export function buildTeamRows(input: {
  members: Member[]
  timers: RunningTimer[]
  entries?: TimeEntry[]
  now: Date
  range?: DateRange
  history?: ReturnType<typeof teamHistory>
}): TeamRow[] {
  const { members, timers, entries, now } = input
  const timestamp = now.getTime()
  const history = input.history ?? teamHistory(entries ?? [], input.range ?? presetRange('today', now), startOfDay(now))
  const active = activeTimers(timers, history.persisted, timestamp)
  const timerByLogin = new Map(active.map((timer) => [timer.login, timer]))

  const logins = new Map(members.map((m) => [m.login, m]))
  for (const t of active)
    if (!logins.has(t.login)) logins.set(t.login, { login: t.login, avatarUrl: null })

  const rows: TeamRow[] = []
  for (const member of logins.values()) {
    const activity = history.members.get(member.login)
    const timer = timerByLogin.get(member.login) ?? null
    const timerStart = timer ? Date.parse(timer.start) : timestamp
    const runningInRange = overlapMs(timerStart, timestamp, history.from, history.until)
    const finishedProjects = activity?.projectMs ?? emptyProjectTimes
    const projectMs = timer && runningInRange > 0
      ? new Map(finishedProjects).set(timer.projectId, (finishedProjects.get(timer.projectId) ?? 0) + runningInRange)
      : finishedProjects
    const latest = activity?.recent.find(({ end }) => end <= timestamp)?.entry ?? activity?.previous ?? null
    rows.push({
      member,
      timer,
      elapsedMs: timestamp - timerStart,
      periodMs: (activity?.periodMs ?? 0) + runningInRange,
      projectMs,
      latest,
      lastEnd: latest?.end ?? null,
      tooLong: timer ? isRunningTooLong(timer.start, now) : false,
    })
  }

  return rows.sort((first, second) => second.periodMs - first.periodMs ||
    (first.member.login < second.member.login ? -1 : Number(first.member.login > second.member.login)))
}
