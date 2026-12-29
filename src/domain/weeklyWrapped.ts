import pictographic from '@unicode/unicode-16.0.0/Binary_Property/Extended_Pictographic/regex.mjs'
import decimalNumber from '@unicode/unicode-16.0.0/General_Category/Decimal_Number/regex.mjs'
import letter from '@unicode/unicode-16.0.0/General_Category/Letter/regex.mjs'
import { split } from 'unicode-default-word-boundary'
import {
  combineStudy, HOUR_MS, measureStudy, studyDays, studySnapshot, studyTimers,
  type StudyActivity, type StudyDay, type StudySession, type StudyWindow,
} from './studyAnalytics'
import type { RunningTimer, TimeEntry } from './types'
import { addWeeks, startOfDay, startOfWeek } from './zoned'
import { completedStudyWeek, completedWrappedEntries, publishedStudyWeek, usesCompletedWrappedSessions, wrappedWeekId, type WrappedWeek } from './wrappedWeek'
import { routineScores } from './studyRoutine'
import { poolAward, FIRST_OVERNIGHT_NIGHT_OWL_WEEK_ID, FIRST_WORDS_AND_DOORZETTER_WEEK_ID, WRAPPED_AWARDS, type WrappedAwardId } from './wrappedAwardIds'
import { scoreDoorzetter } from './doorzetter'
import { eligibleForComeback, FIRST_COMEBACK_MEMBERSHIP_WEEK, type MembershipHistory } from './comeback'

export { WRAPPED_AWARDS, type WrappedAwardId } from './wrappedAwardIds'

export interface WrappedTrophyAward {
  id: WrappedAwardId
  winner: Omit<WrappedWinner, 'score'> & { score?: number }
}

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

export interface WrappedProject {
  readonly id: string
  readonly ms: number
}

function rankedMembers(values: ReadonlyMap<string, number>): WrappedRank[] {
  const ordered = [...values].filter(([, ms]) => ms > 0)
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
  sessions: readonly StudySession[]
  team: StudyActivity
  people: ReadonlyMap<string, StudyActivity>
  completed: ReadonlyMap<string, CompletedStudy>
}

interface CompletedStudy { count: number; ms: number; longest: number; descriptionScore: number }

const emoji = new RegExp(`${pictographic.source}|[0-9#*]\\uFE0F?\\u20E3`, 'g')

function descriptionWordCount(description: string) {
  let words = 0
  for (const span of split(description)) {
    const text = span.replace(emoji, '')
    if (letter.test(text) || decimalNumber.test(text)) words++
  }
  return words
}

function measureWeek(sessions: readonly StudySession[], week: WrappedWeek, calendar: readonly StudyDay[], zone: string,
  completedOnly = false): WeeklyMeasurement {
  const byLogin = new Map<string, StudySession[]>()
  const completed = new Map<string, CompletedStudy>()
  const countWords = wrappedWeekId(week) >= FIRST_WORDS_AND_DOORZETTER_WEEK_ID
  for (const session of sessions) {
    const completedHere = completedOnly ? session.start >= week.start && session.end <= week.end
      : !session.running && session.end >= week.start && session.end < week.end
    if (completedHere) {
      const duration = session.end - session.start
      const total = completed.get(session.login) ?? { count: 0, ms: 0, longest: 0, descriptionScore: 0 }
      total.count++
      total.ms += duration
      total.longest = Math.max(total.longest, duration)
      if (countWords && typeof session.description === 'string') {
        total.descriptionScore += descriptionWordCount(session.description)
      }
      completed.set(session.login, total)
    }
    if (session.end > week.start) {
      const list = byLogin.get(session.login)
      if (list) list.push(session)
      else byLogin.set(session.login, [session])
    }
  }
  return { days: calendar, sessions, completed, team: measureStudy(sessions, week, calendar, zone, { hourly: false }),
    people: new Map([...byLogin].map(([login, list]) => [login, measureStudy(list, week, calendar, zone)])) }
}

const weeklyCache = new WeakMap<readonly TimeEntry[], Map<string, WeeklyMeasurement>>()

function historicalWeek(entries: readonly TimeEntry[], week: WrappedWeek, zone: string, completedOnly: boolean) {
  const key = `${zone}/${week.key}/${completedOnly}`
  let cache = weeklyCache.get(entries)
  if (!cache) { cache = new Map(); weeklyCache.set(entries, cache) }
  const cached = cache.get(key)
  if (cached) return cached
  const days = studyDays(week, zone)
  const sessions = studySnapshot(entries).sessions.filter((session) =>
    completedOnly ? session.start >= week.start && session.start < week.end : session.start < week.end && session.end >= week.start)
  const report = measureWeek(sessions, week, days, zone, completedOnly)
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
  return { ...base, people, team: combineStudy(base.team, live.team) }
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
  sessions: readonly StudySession[]
}

const archiveCache = new WeakMap<readonly TimeEntry[], Map<string, WrappedArchive>>()

function getArchive(entries: readonly TimeEntry[], end: number, zone: string, completedOnly: boolean): WrappedArchive {
  let cache = archiveCache.get(entries)
  if (!cache) { cache = new Map(); archiveCache.set(entries, cache) }
  const key = `${zone}/${end}/${completedOnly}`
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
  const archive = { first: Number.isFinite(first) ? first : null, reliableStart, end, days, weeks, projects: new Map(), sessions }
  if (cache.size >= 2) cache.delete(cache.keys().next().value!)
  cache.set(key, archive)
  return archive
}

function projectHistory(archive: WrappedArchive, login: string, zone: string) {
  const cached = archive.projects.get(login)
  if (cached) return cached
  const result = new Map<number, Map<string, number>>()
  if (archive.reliableStart !== null) {
    const window = { start: archive.reliableStart, end: archive.end }
    const days = archive.days.filter((day) => day.start >= window.start)
    const own = archive.sessions.filter((session) => session.login === login)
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

const SPECIALIST_MINIMUM = 3 * HOUR_MS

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

export interface WrappedWinner {
  login: string
  score: number
  actual?: number
  previous?: number
  total?: number
  count?: number
  projectId?: string
  dayStart?: number
}

export interface WrappedAward {
  id: WrappedAwardId
  winner: WrappedWinner
}

function pastHistory(archive: WrappedArchive, before: number) {
  const low = archive.reliableStart
  return low === null ? [] : [...archive.weeks].filter(([start]) => start >= low && start < before)
}

const awardCache = new WeakMap<WeeklyMeasurement, WeakMap<WrappedArchive, {
  selected: WrappedAwardId
  roster: ReadonlySet<string> | undefined
  memberships: MembershipHistory | undefined
  awards: readonly WrappedAward[]
}>>()
const noAwards: readonly WrappedAward[] = []

function awardsFor(current: WeeklyMeasurement, previous: WeeklyMeasurement, archive: WrappedArchive, week: WrappedWeek, zone: string,
  priorAvailable: boolean, workspaceId?: string, eligibleMembers?: ReadonlySet<string>, memberships?: MembershipHistory, priorRecords?: ReadonlyMap<string, number>): readonly WrappedAward[] {
  let byArchive = awardCache.get(current)
  if (!byArchive) { byArchive = new WeakMap(); awardCache.set(current, byArchive) }
  const cached = byArchive.get(archive)
  const selected = poolAward(wrappedWeekId(week), workspaceId)
  if (!priorRecords && cached && cached.selected === selected && cached.roster === eligibleMembers && cached.memberships === memberships) return cached.awards
  const scores = new Map<WrappedAwardId, WrappedWinner>()
  const weekId = wrappedWeekId(week)
  const newRules = weekId >= FIRST_WORDS_AND_DOORZETTER_WEEK_ID
  const requireComebackMembership = weekId >= FIRST_COMEBACK_MEMBERSHIP_WEEK
  const membershipWeek = { ...week, zone }
  const weeklyTieBreak = (login: string, best: string) =>
    (current.people.get(login)?.ms ?? 0) - (current.people.get(best)?.ms ?? 0) || best.localeCompare(login, 'en')
  const add = (id: WrappedAwardId, winner: WrappedWinner) => {
    if (!(winner.score > 0) && id !== 'nineToFive') return
    const best = scores.get(id)
    if (!best) { scores.set(id, winner); return }
    const delta = id === 'specialist' || id === 'focusser'
      ? Number(BigInt(winner.actual!) * BigInt(best.count ?? best.total!) - BigInt(best.actual!) * BigInt(winner.count ?? winner.total!))
      : winner.score - best.score
    const tieBreak = () => id === 'nineToFive'
      ? winner.count! - best.count! || best.login.localeCompare(winner.login, 'en')
      : (id === 'focusser' ? winner.count! - best.count! : id === 'specialist' ? winner.actual! - best.actual! : 0)
      || weeklyTieBreak(winner.login, best.login)
    if (delta > 0 || (delta === 0 && tieBreak() > 0)) scores.set(id, winner)
  }
  const records = new Map<string, number>(priorRecords)
  for (const [, past] of pastHistory(archive, week.start)) {
    for (const [login, person] of past.people) records.set(login, Math.max(person.ms, records.get(login) ?? 0))
  }
  const firstPlaces = new Map<string, number>()
  for (const day of current.team.days.values()) {
    let best = 0
    for (const ms of day.members.values()) best = Math.max(best, ms)
    for (const [login, ms] of day.members) {
      if (ms === best && ms > 0) firstPlaces.set(login, (firstPlaces.get(login) ?? 0) + 1)
    }
  }
  for (const [login, activity] of current.people) {
    const hours = activityByHour(activity)
    const projects = topProjects(activity)
    const top = projects[0]
    add('grinder', { login, score: activity.ms })
    const member = login.toLowerCase()
    if (priorAvailable && (!requireComebackMembership ||
        (eligibleMembers?.has(member) && eligibleForComeback(memberships, member, weekId, membershipWeek)))) {
      const earlier = previous.people.get(login)?.ms ?? 0
      add('comeback', { login, score: activity.ms - earlier, actual: activity.ms, previous: earlier })
    }
    let peakDay: WrappedWinner = { login, score: 0 }
    let weekend = 0
    for (const day of current.days) {
      const score = activity.days.get(day.start)?.ms ?? 0
      if (score > peakDay.score) peakDay = { login, score, dayStart: day.start }
      if (day.weekday >= 5) weekend += score
    }
    add('peakDay', peakDay)
    add('earlyBird', { login, score: timeFrom(hours, 5, 9) })
    const beforeDawn = weekId >= FIRST_OVERNIGHT_NIGHT_OWL_WEEK_ID ? timeFrom(hours, 0, 5) : 0
    add('nightOwl', { login, score: timeFrom(hours, 20, 24) + beforeDawn })
    add('weekendWarrior', { login, score: weekend })
    add('podiumKing', { login, score: firstPlaces.get(login) ?? 0 })
    if (top && activity.ms >= SPECIALIST_MINIMUM) {
      add('specialist', { login, score: top.ms / activity.ms, actual: top.ms, total: activity.ms, projectId: top.id })
    }
    const previousBest = records.get(login)
    if (previousBest) {
      add('recordBreaker', { login, score: activity.ms - previousBest, actual: activity.ms, previous: previousBest })
    }
  }
  for (const [login, completed] of current.completed) {
    add('marathon', { login, score: completed.longest })
    if (selected === 'babbelaar') add('babbelaar', { login, score: completed.descriptionScore })
    if (completed.count >= 5 && (current.people.get(login)?.ms ?? 0) >= 10 * HOUR_MS) {
      add('focusser', { login, score: completed.ms / completed.count, actual: completed.ms, count: completed.count })
    }
  }
  for (const rank of rankedMembers(current.team.members)) {
    if (rank.rank === 2) add('runnerUp', { login: rank.login, score: 2, actual: rank.ms })
  }
  if (selected === 'nineToFive') {
    for (const [login, result] of routineScores(current.sessions, current.days, zone)) {
      if (!eligibleMembers || eligibleMembers.has(login.toLowerCase())) add('nineToFive', { login, ...result })
    }
  }
  if (newRules) {
    const { scores: weighted, denominator } = scoreDoorzetter(current.sessions, week, eligibleMembers)
    let winner: string | undefined
    let best = 0n
    let bestStudyMs = 0
    for (const [login, { numerator, studyMs }] of weighted) {
      if (numerator > best || (numerator === best && winner !== undefined &&
          (studyMs - bestStudyMs || winner.localeCompare(login, 'en')) > 0)) {
        winner = login
        best = numerator
        bestStudyMs = studyMs
      }
    }
    if (winner !== undefined) add('doorzetter', { login: winner, score: Number(best) / denominator })
  }
  const awards = WRAPPED_AWARDS.flatMap((id) => {
    const winner = scores.get(id)
    return winner ? [{ id, winner }] : []
  })
  if (!priorRecords) byArchive.set(archive, { selected, roster: eligibleMembers, memberships, awards })
  return awards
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

interface WrappedInput {
  workspaceId?: string
  entries: readonly TimeEntry[]; timers: readonly RunningTimer[]; now: number
  zone: string; week: WrappedWeek; verified: boolean
  eligibleMembers?: ReadonlySet<string>
  memberships?: MembershipHistory
  priorRecords?: ReadonlyMap<string, number>
}
function recapMeasurements({ entries, timers, now, zone, week, verified }: WrappedInput) {
  const latest = publishedStudyWeek(now, zone)
  const completedOnly = usesCompletedWrappedSessions(wrappedWeekId(week))
  const rawSessions = completedOnly ? studySnapshot(entries).sessions : undefined
  if (completedOnly) entries = completedWrappedEntries(entries, zone)
  const archive = getArchive(entries, completedOnly ? week.end : latest.end, zone, completedOnly)
  let first = archive.first ?? Infinity
  for (const session of rawSessions ?? []) if (session.start < week.end) first = Math.min(first, session.start)
  const oldest = Number.isFinite(first) ? first : null
  const live = completedOnly ? [] : studyTimers(studySnapshot(entries), timers, now)
  const old = completedStudyWeek(week.start, zone)
  const validWeek = week.end <= latest.end && week.start < week.end
  const currentLive = validWeek ? windowSessions(live, week) : []
  const previousLive = validWeek ? windowSessions(live, old) : []
  const current = validWeek ? withLiveWeek(historicalWeek(entries, week, zone, completedOnly), currentLive, week, zone)
    : measureWeek([], week, [], zone)
  const previous = validWeek ? withLiveWeek(historicalWeek(entries, old, zone, completedOnly), previousLive, old, zone)
    : measureWeek([], old, [], zone)
  const withinCoverage = oldest !== null && week.end > oldest
  const priorAvailable = completedOnly || (archive.reliableStart !== null && old.start >= archive.reliableStart)
  const provisional = !verified || currentLive.length > 0 || previousLive.length > 0 ||
    (!completedOnly && archive.reliableStart !== null && week.start < archive.reliableStart)
  const availability = !validWeek || (!withinCoverage && !currentLive.length && week.key !== latest.key) ? 'unavailable'
    : provisional ? 'provisional' : !current.team.ms && !current.completed.size ? 'empty' : 'ready'
  return { archive, oldest, current, previous, priorAvailable, availability } as const
}
export function weeklyWrappedAwards(input: WrappedInput) {
  return verifiedWeeklyWrappedAwards(input) ?? noAwards
}

export function verifiedWeeklyWrappedAwards(input: WrappedInput): readonly WrappedAward[] | null {
  if (!input.verified) return null
  const { archive, current, previous, priorAvailable, availability } = recapMeasurements(input)
  if (availability === 'empty') return noAwards
  return availability === 'ready'
    ? awardsFor(current, previous, archive, input.week, input.zone, priorAvailable, input.workspaceId, input.eligibleMembers, input.memberships, input.priorRecords)
    : null
}
export function weeklyWrapped(input: WrappedInput & { login: string }) {
  const { login, zone, week } = input
  const completedOnly = usesCompletedWrappedSessions(wrappedWeekId(week))
  const { archive, oldest, current, previous, priorAvailable, availability } = recapMeasurements(input)
  const eligible = availability === 'ready'
  const own = current.people.get(login) ?? measureStudy([], week, current.days, zone)
  const ownProjects = topProjects(own)
  const history = pastHistory(archive, week.start)
  const ownRank = rankedMembers(current.team.members)
  const rank = ownRank.find((person) => person.login === login) ?? null
  const priorRank = eligible && priorAvailable
    ? rankedMembers(previous.team.members).find((person) => person.login === login) ?? null : null
  const progression: WrappedRankPoint[] = eligible ? history.slice(-4).flatMap(([start, value]) => {
    const rows = rankedMembers(new Map([...value.people].map(([member, record]) => [member, record.ms])))
    const found = rows.find((row) => row.login === login)
    return found ? [{ start, rank: found.rank, participants: rows.length }] : []
  }) : []
  let gap = Infinity
  const rivals: WrappedRank[] = []
  if (rank && eligible) for (const other of ownRank) {
    if (other.login === login) continue
    const difference = Math.abs(other.ms - rank.ms)
    if (difference < gap) { gap = difference; rivals.length = 0 }
    if (difference === gap) rivals.push(other)
  }
  const awards = eligible ? awardsFor(current, previous, archive, week, zone, priorAvailable, input.workspaceId, input.eligibleMembers, input.memberships) : noAwards
  const rhythm = wrappedRhythm(own, current.days)
  const priorMs = priorAvailable ? previous.people.get(login)?.ms ?? 0 : null
  return {
    week, availability, oldest, awards,
    personal: { ms: own.ms, sessions: own.count, activeDays: own.days.size, previous: priorMs, projects: ownProjects, rhythm,
      records: eligible && own.ms ? personalRecords(own, ownProjects, history, projectHistory(archive, login, zone), login) : [],
      rank, priorRank, progression, rivals, gap: Number.isFinite(gap) ? gap : null,
      awards: awards.filter(({ winner }) => completedOnly ? winner.login.toLowerCase() === login.toLowerCase() : winner.login === login)
        .map(({ id }) => id),
    },
    team: { ms: current.team.ms, members: ownRank.length, projects: topProjects(current.team), sessions: current.team.count,
      previous: priorAvailable ? previous.team.ms : null, ranking: ownRank },
  }
}

export type WeeklyWrapped = ReturnType<typeof weeklyWrapped>
