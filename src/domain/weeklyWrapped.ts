import {
  combineStudy, HOUR_MS, measureStudy, studyDays, studySnapshot, studyTimers,
  type StudyActivity, type StudyDay, type StudySession, type StudyWindow,
} from './studyAnalytics'
import type { RunningTimer, StudyGroup, TimeEntry } from './types'
import { addWeeks, startOfDay, startOfWeek } from './zoned'
import { completedStudyWeek, publishedStudyWeek, type WrappedWeek } from './wrappedWeek'

export interface WrappedRank {
  readonly login: string
  readonly ms: number
  readonly rank: number
}

interface WrappedRankPoint {
  readonly start: number
  readonly rank: number
  readonly participants: number
}

export interface WrappedGroupRank {
  readonly id: string
  readonly name: string
  readonly rank: number | null
  readonly participants: number
  readonly priorRank: number | null
  readonly progression: readonly WrappedRankPoint[]
}

export interface WrappedProject {
  readonly id: string
  readonly ms: number
}

function rankedMembers(values: ReadonlyMap<string, number>, members?: readonly string[]): WrappedRank[] {
  const scope = members ? new Set(members) : undefined
  const ordered = [...values].filter(([login, ms]) => ms > 0 && (!scope || scope.has(login)))
    .sort((first, second) => second[1] - first[1] || first[0].localeCompare(second[0]))
  let score = -1
  let rank = 0
  return ordered.map(([login, ms], index) => {
    if (ms !== score) { score = ms; rank = index + 1 }
    return { login, ms, rank }
  })
}

function topProjects(activity: StudyActivity): WrappedProject[] {
  return [...activity.projects].flatMap(([id, project]) => id === null ? [] : [{ id, ms: project.ms }])
    .sort((first, second) => second.ms - first.ms || first.id.localeCompare(second.id))
}

function windowSessions(sessions: readonly StudySession[], window: StudyWindow) {
  return sessions.filter((session) => session.start < window.end && session.end > window.start)
}

interface WeeklyMeasurement {
  days: readonly StudyDay[]
  team: StudyActivity
  people: ReadonlyMap<string, StudyActivity>
}

function measureWeek(sessions: readonly StudySession[], week: WrappedWeek, calendar: readonly StudyDay[], zone: string): WeeklyMeasurement {
  const byLogin = new Map<string, StudySession[]>()
  for (const session of sessions) {
    const list = byLogin.get(session.login)
    if (list) list.push(session)
    else byLogin.set(session.login, [session])
  }
  return { days: calendar, team: measureStudy(sessions, week, calendar, zone, { hourly: false }),
    people: new Map([...byLogin].map(([login, list]) => [login, measureStudy(list, week, calendar, zone)])) }
}

const weeklyCache = new WeakMap<readonly TimeEntry[], Map<string, WeeklyMeasurement>>()

function historicalWeek(entries: readonly TimeEntry[], week: WrappedWeek, zone: string) {
  const key = `${zone}/${week.key}`
  let cache = weeklyCache.get(entries)
  if (!cache) { cache = new Map(); weeklyCache.set(entries, cache) }
  const cached = cache.get(key)
  if (cached) return cached
  const days = studyDays(week, zone)
  const report = measureWeek(windowSessions(studySnapshot(entries).sessions, week), week, days, zone)
  if (cache.size >= 12) cache.delete(cache.keys().next().value!)
  cache.set(key, report)
  return report
}

function withLiveWeek(base: WeeklyMeasurement, running: readonly StudySession[], week: WrappedWeek, zone: string) {
  if (!running.length) return base
  const live = measureWeek(running, week, base.days, zone)
  const people = new Map(base.people)
  for (const [login, activity] of live.people) {
    const initial = people.get(login)
    people.set(login, initial ? combineStudy(initial, activity) : activity)
  }
  return { days: base.days, people, team: combineStudy(base.team, live.team) }
}

interface HistoricPerson {
  ms: number
  activeDays: number
  bestDay: number
}

interface HistoricWeek {
  people: ReadonlyMap<string, HistoricPerson>
}

interface WrappedArchive {
  first: number | null
  reliableStart: number | null
  end: number
  days: readonly StudyDay[]
  weeks: ReadonlyMap<number, HistoricWeek>
  projects: Map<string, ReadonlyMap<number, ReadonlyMap<string, number>>>
}

const archiveCache = new WeakMap<readonly TimeEntry[], Map<string, WrappedArchive>>()

function getArchive(entries: readonly TimeEntry[], end: number, zone: string): WrappedArchive {
  let cache = archiveCache.get(entries)
  if (!cache) { cache = new Map(); archiveCache.set(entries, cache) }
  const key = `${zone}/${end}`
  const cached = cache.get(key)
  if (cached) return cached
  const sessions = studySnapshot(entries).sessions
  let first = Infinity
  for (const session of sessions) if (session.start < end) first = Math.min(first, session.start)
  const start = Number.isFinite(first) ? startOfWeek(first, zone).getTime() : end
  const reliableStart = Number.isFinite(first)
    ? (first === start ? start : startOfDay(addWeeks(start, 1, zone), zone).getTime()) : null
  const days = studyDays({ start, end }, zone)
  const report = measureStudy(sessions, { start, end }, days, zone, { hourly: false })
  const weeks = new Map<number, { people: Map<string, HistoricPerson> }>()
  let beginning = start
  for (const day of days) {
    if (day.weekday === 0) beginning = day.start
    const activity = report.days.get(day.start)
    if (!activity) continue
    let week = weeks.get(beginning)
    if (!week) { week = { people: new Map() }; weeks.set(beginning, week) }
    for (const [login, ms] of activity.members) {
      const current = week.people.get(login) ?? { ms: 0, activeDays: 0, bestDay: 0 }
      week.people.set(login, { ms: current.ms + ms, activeDays: current.activeDays + 1, bestDay: Math.max(current.bestDay, ms) })
    }
  }
  const archive = { first: Number.isFinite(first) ? first : null, reliableStart, end, days, weeks, projects: new Map() }
  if (cache.size >= 2) cache.delete(cache.keys().next().value!)
  cache.set(key, archive)
  return archive
}

function projectHistory(archive: WrappedArchive, entries: readonly TimeEntry[], login: string, zone: string) {
  const cached = archive.projects.get(login)
  if (cached) return cached
  const result = new Map<number, Map<string, number>>()
  if (archive.reliableStart !== null) {
    const window = { start: archive.reliableStart, end: archive.end }
    const days = archive.days.filter((day) => day.start >= window.start)
    const own = studySnapshot(entries).sessions.filter((session) => session.login === login)
    const study = measureStudy(own, window, days, zone, { hourly: false })
    let beginning = window.start
    for (const day of days) {
      if (day.weekday === 0) beginning = day.start
      const activity = study.days.get(day.start)
      if (!activity) continue
      let projects = result.get(beginning)
      if (!projects) { projects = new Map(); result.set(beginning, projects) }
      for (const [id, ms] of activity.projects) if (id !== null) projects.set(id, (projects.get(id) ?? 0) + ms)
    }
  }
  if (archive.projects.size >= 8) archive.projects.delete(archive.projects.keys().next().value!)
  archive.projects.set(login, result)
  return result
}

function activityByHour(activity: StudyActivity) {
  const hours: number[] = Array(24).fill(0)
  activity.hours.forEach((ms, index) => { const hour = index % 24; hours[hour] = (hours[hour] ?? 0) + ms })
  return hours
}

function timeFrom(hours: readonly number[], from: number, until: number) {
  return hours.slice(from, until).reduce((sum, duration) => sum + duration, 0)
}

const MEANINGFUL_SUBJECT = HOUR_MS / 2
const SPECIALIST_MINIMUM = 3 * HOUR_MS

export function wrappedPersonality(activity: StudyActivity, projects: readonly WrappedProject[], hours = activityByHour(activity)) {
  if (activity.ms < 1.5 * HOUR_MS || activity.count < 2) return null
  const morning = timeFrom(hours, 5, 9) / activity.ms
  const night = timeFrom(hours, 20, 24) / activity.ms
  const specialization = (projects[0]?.ms ?? 0) / activity.ms
  const varied = projects.filter(({ ms }) => ms >= MEANINGFUL_SUBJECT).length
  if (morning >= 0.45 && morning >= night) return { id: 'earlyBird' as const, metric: morning }
  if (night >= 0.45) return { id: 'nightOwl' as const, metric: night }
  if (specialization >= 0.75) return { id: 'specialist' as const, metric: specialization }
  if (varied >= 3) return { id: 'allRounder' as const, metric: varied }
  if (activity.days.size >= 5) return { id: 'consistent' as const, metric: activity.days.size }
  return { id: 'balanced' as const, metric: activity.days.size }
}

export function wrappedRhythm(activity: StudyActivity, days: readonly StudyDay[]) {
  const hours = activityByHour(activity)
  const daily = days.map((day) => ({ day, ms: activity.days.get(day.start)?.ms ?? 0 }))
  const busiest = daily.reduce<(typeof daily)[number] | null>((best, row) => row.ms > (best?.ms ?? 0) ? row : best, null)
  const maximumHour = Math.max(...hours)
  const weekend = daily.filter(({ day }) => day.weekday >= 5).reduce((sum, row) => sum + row.ms, 0)
  return { hours, daily, busiest, peakHour: maximumHour ? hours.indexOf(maximumHour) : null, weekend, weekdays: activity.ms - weekend,
    parts: { morning: timeFrom(hours, 5, 12), afternoon: timeFrom(hours, 12, 17), evening: timeFrom(hours, 17, 20),
      night: timeFrom(hours, 20, 24) + timeFrom(hours, 0, 5) } }
}

export const WRAPPED_AWARDS = ['grinder', 'comeback', 'consistent', 'earlyBird', 'nightOwl', 'allRounder', 'specialist', 'recordBreaker'] as const
export type WrappedAwardId = typeof WRAPPED_AWARDS[number]

export interface WrappedWinner {
  login: string
  score: number
  actual?: number
  previous?: number
  projectId?: string
}

export interface WrappedAward {
  id: WrappedAwardId
  winners: readonly WrappedWinner[]
}

function pastHistory(archive: WrappedArchive, before: number) {
  const low = archive.reliableStart
  return low === null ? [] : [...archive.weeks].filter(([start]) => start >= low && start < before)
}

function awardsFor(current: WeeklyMeasurement, previous: WeeklyMeasurement, history: readonly [number, HistoricWeek][],
  priorAvailable: boolean): WrappedAward[] {
  const scores = new Map<WrappedAwardId, WrappedWinner[]>()
  const add = (id: WrappedAwardId, winner: WrappedWinner) => {
    if (!(winner.score > 0)) return
    const compared = scores.get(id) ?? []
    const best = compared[0]
    const delta = id === 'specialist' && best ?
      Math.sign(Number(BigInt(winner.actual!) * BigInt(current.people.get(best.login)!.ms)
        - BigInt(best.actual!) * BigInt(current.people.get(winner.login)!.ms))) : winner.score - (best?.score ?? 0)
    if (delta > 0) scores.set(id, [winner])
    else if (delta === 0) compared.push(winner)
  }
  for (const [login, activity] of current.people) {
    const hours = activityByHour(activity)
    const projects = topProjects(activity)
    const top = projects[0]
    add('grinder', { login, score: activity.ms })
    if (priorAvailable) {
      const earlier = previous.people.get(login)?.ms ?? 0
      add('comeback', { login, score: activity.ms - earlier, actual: activity.ms, previous: earlier })
    }
    add('consistent', { login, score: activity.days.size })
    add('earlyBird', { login, score: timeFrom(hours, 5, 9) })
    add('nightOwl', { login, score: timeFrom(hours, 20, 24) })
    add('allRounder', { login, score: projects.filter(({ ms }) => ms >= MEANINGFUL_SUBJECT).length })
    if (top && activity.ms >= SPECIALIST_MINIMUM) {
      add('specialist', { login, score: top.ms / activity.ms, actual: top.ms, projectId: top.id })
    }
    const previousWeeks = history.flatMap(([, week]) => {
      const person = week.people.get(login)
      return person?.ms ? [person.ms] : []
    })
    if (previousWeeks.length >= 2) {
      const previousBest = Math.max(...previousWeeks)
      add('recordBreaker', { login, score: activity.ms - previousBest, actual: activity.ms, previous: previousBest })
    }
  }
  return WRAPPED_AWARDS.flatMap((id) => {
    const winners = scores.get(id)
    return winners ? [{ id, winners: winners.sort((first, second) => first.login.localeCompare(second.login)) }] : []
  })
}

export interface WrappedRecord {
  id: 'weekly' | 'daily' | 'days' | 'project'
  current: number
  previous: number
  status: 'new' | 'tied' | 'prior'
  projectId?: string
}

function personalRecords(activity: StudyActivity, projects: readonly WrappedProject[], history: readonly [number, HistoricWeek][],
  previousProjects: ReadonlyMap<number, ReadonlyMap<string, number>>, login: string): WrappedRecord[] {
  const rows = history.flatMap(([, week]) => {
    const person = week.people.get(login)
    return person ? [person] : []
  })
  if (!rows.length) return []
  const record = (id: WrappedRecord['id'], current: number, previous: number, projectId?: string): WrappedRecord => ({
    id, current, previous, projectId, status: current > previous ? 'new' : current === previous ? 'tied' : 'prior',
  })
  const records = [
    record('weekly', activity.ms, Math.max(...rows.map((row) => row.ms))),
    record('daily', Math.max(0, ...[...activity.days.values()].map(({ ms }) => ms)), Math.max(...rows.map((row) => row.bestDay))),
    record('days', activity.days.size, Math.max(...rows.map((row) => row.activeDays))),
  ]
  const projectBest = projects.flatMap((project) => {
    const earlier = Math.max(0, ...history.map(([start]) => previousProjects.get(start)?.get(project.id) ?? 0))
    return earlier > 0 ? [record('project', project.ms, earlier, project.id)] : []
  }).sort((first, second) => (second.current - second.previous) - (first.current - first.previous))[0]
  if (projectBest) records.push(projectBest)
  return records
}

export function weeklyWrapped({ entries, timers, groups, login, now, zone, week, verified }: {
  entries: readonly TimeEntry[]; timers: readonly RunningTimer[]; groups: readonly StudyGroup[]; login: string; now: number
  zone: string; week: WrappedWeek; verified: boolean
}) {
  const latest = publishedStudyWeek(now, zone)
  const archive = getArchive(entries, latest.end, zone)
  const snapshot = studySnapshot(entries)
  const live = studyTimers(snapshot, timers, now)
  const old = completedStudyWeek(week.start, zone)
  const validWeek = week.end <= latest.end && week.start < week.end
  const currentLive = validWeek ? windowSessions(live, week) : []
  const previousLive = validWeek ? windowSessions(live, old) : []
  const current = validWeek ? withLiveWeek(historicalWeek(entries, week, zone), currentLive, week, zone) : measureWeek([], week, [], zone)
  const previous = validWeek ? withLiveWeek(historicalWeek(entries, old, zone), previousLive, old, zone) : measureWeek([], old, [], zone)
  const withinCoverage = archive.first !== null && week.end > archive.first
  const priorAvailable = archive.reliableStart !== null && old.start >= archive.reliableStart
  const provisional = !verified || currentLive.length > 0 || previousLive.length > 0 ||
    (archive.reliableStart !== null && week.start < archive.reliableStart)
  const availability = !validWeek || (!withinCoverage && !currentLive.length && week.key !== latest.key) ? 'unavailable'
    : provisional ? 'provisional' : !current.team.ms ? 'empty' : 'ready'
  const eligible = availability === 'ready'
  const own = current.people.get(login) ?? measureStudy([], week, current.days, zone)
  const ownProjects = topProjects(own)
  const history = pastHistory(archive, week.start)
  const ownRank = rankedMembers(current.team.members)
  const rank = ownRank.find((person) => person.login === login) ?? null
  const priorRankFor = (members?: readonly string[]) => eligible && priorAvailable
    ? rankedMembers(previous.team.members, members).find((person) => person.login === login) ?? null : null
  const recentRankTotals = eligible ? history.slice(-4).map(([start, value]) => ({ start,
    totals: new Map([...value.people].map(([member, record]) => [member, record.ms])),
  })) : []
  const progressionFor = (members?: readonly string[]): WrappedRankPoint[] => recentRankTotals.flatMap(({ start, totals }) => {
    const rows = rankedMembers(totals, members)
    const found = rows.find((row) => row.login === login)
    return found ? [{ start, rank: found.rank, participants: rows.length }] : []
  })
  const groupRanks = groups.flatMap((group): WrappedGroupRank[] => {
    if (!group.members.includes(login)) return []
    const groupRank = rankedMembers(current.team.members, group.members)
    return [{ id: group.id, name: group.name, rank: groupRank.find((person) => person.login === login)?.rank ?? null,
      participants: groupRank.length, priorRank: priorRankFor(group.members)?.rank ?? null, progression: progressionFor(group.members) }]
  })
  let gap = Infinity
  const rivals: WrappedRank[] = []
  if (rank && eligible) for (const other of ownRank) {
    if (other.login === login) continue
    const difference = Math.abs(other.ms - rank.ms)
    if (difference < gap) { gap = difference; rivals.length = 0 }
    if (difference === gap) rivals.push(other)
  }
  const awards = eligible ? awardsFor(current, previous, history, priorAvailable) : []
  const rhythm = wrappedRhythm(own, current.days)
  const priorMs = priorAvailable ? previous.people.get(login)?.ms ?? 0 : null
  return {
    week, availability, oldest: archive.first, awards,
    personal: { ms: own.ms, sessions: own.count, activeDays: own.days.size, previous: priorMs, projects: ownProjects, rhythm,
      personality: wrappedPersonality(own, ownProjects, rhythm.hours),
      records: eligible && own.ms ? personalRecords(own, ownProjects, history, projectHistory(archive, entries, login, zone), login) : [],
      rank, priorRank: priorRankFor(), groups: groupRanks, progression: progressionFor(), rivals, gap: Number.isFinite(gap) ? gap : null,
      awards: awards.filter((award) => award.winners.some((winner) => winner.login === login)).map(({ id }) => id),
    },
    team: { ms: current.team.ms, members: ownRank.length, projects: topProjects(current.team), sessions: current.team.count,
      previous: priorAvailable ? previous.team.ms : null, ranking: ownRank },
  }
}

export type WeeklyWrapped = ReturnType<typeof weeklyWrapped>
