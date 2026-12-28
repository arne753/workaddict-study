import { cleanRepos, isBoardRef } from '../domain/issueRef'
import { isRole } from '../domain/permissions'
import { isSuggestionReaction, suggestionDescriptionMax, suggestionNameMax, type FeatureSuggestion } from '../domain/featureSuggestions'
import { isValidZone } from '../domain/zoneNames'
import { isWrappedWeekId, usesCompletedWrappedSessions, type WrappedViews } from '../domain/wrappedWeek'
import { confirmedAwardsForRule, confirmedWrappedAwards, type BabbelaarWordConfirmations, type WrappedAwardLedger } from '../domain/lifetimeTrophies'
import { FIRST_OVERNIGHT_NIGHT_OWL_WEEK_ID, poolAward } from '../domain/wrappedAwardIds'
import { confirmedComebacks, type ComebackConfirmations, type MembershipHistory } from '../domain/comeback'
import type { StudyWindow } from '../domain/studyAnalytics'
import {
  EMPTY_WORKSPACE,
  PROJECT_COLORS,
  type Project,
  type Role,
  type RolesFile,
  type RunningTimer,
  type StudyAssignments,
  type Tag,
  type TimeEntry,
  type TrackerMeta,
  type Workspace,
} from '../domain/types'

/*
 * Every file in the data repository can be written by any member with push access, so its
 * content is untrusted input. Codecs split a file into what the app may use (`value`) and what
 * it must leave alone (`rest`), and put `rest` back unchanged when the app writes the file.
 */

export interface Decoded<T, R> {
  value: T
  rest: R
  /** Number of records that failed validation (kept in `rest`, not shown). */
  issues: number
  /** The file's root has the wrong shape: nothing in it can be used, and it must not be written. */
  unreadable: boolean
}

export interface Codec<T, R = unknown> {
  /** `path` is the file's repository path; some rules depend on it (the owner's login). */
  decode(raw: unknown, path: string): Decoded<T, R>
  encode(value: T, rest: R): unknown
}

/** GitHub logins and `clockify.<name>` pseudo-logins of former members. */
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9.-]{0,99}$/
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}){1,2}$/
const ENTRY_PATH = /^entries\/([^/]+)\/\d{4}-\d{2}\.json$/
const TIMER_PATH = /^timers\/([^/]+)\.json$/

export function isLogin(value: unknown): value is string {
  return typeof value === 'string' && LOGIN.test(value)
}

export function isIsoTimestamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value))
}

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR.test(value)
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isString)
}

function isFeatureSuggestion(value: unknown): value is FeatureSuggestion {
  return isObject(value) && isNonEmptyString(value.id) &&
    isString(value.name) && value.name.trim().length > 0 && value.name.length <= suggestionNameMax &&
    isString(value.description) && value.description.trim().length > 0 && value.description.length <= suggestionDescriptionMax &&
    isLogin(value.author) && isIsoTimestamp(value.createdAt) && isObject(value.votes) &&
    Object.entries(value.votes).every(([login, vote]) =>
      isLogin(login) && login === login.toLowerCase() && isSuggestionReaction(vote))
}

export const featureSuggestionsCodec: Codec<{ active: FeatureSuggestion[] }, Record<string, unknown>> = {
  decode(raw) {
    if (!isObject(raw) || !Array.isArray(raw.active) || !raw.active.every(isFeatureSuggestion) ||
        new Set(raw.active.map(({ id }) => id)).size !== raw.active.length) {
      return { value: { active: [] }, rest: {}, unreadable: true, issues: 0 }
    }
    const { active, ...rest } = raw
    return { value: { active }, rest, unreadable: false, issues: 0 }
  },
  encode({ active }, rest) {
    return { ...rest, active }
  },
}

export const projectFavoritesCodec: Codec<string[], Record<string, unknown>> = {
  decode(raw) {
    if (!isObject(raw) || !isStringArray(raw.favoriteProjectIds) || raw.favoriteProjectIds.some((id) => !id)) {
      return { value: [], rest: {}, unreadable: true, issues: 0 }
    }
    const { favoriteProjectIds, ...rest } = raw
    return { value: [...new Set(favoriteProjectIds)], rest, unreadable: false, issues: 0 }
  },
  encode(favoriteProjectIds, rest) {
    return { ...rest, favoriteProjectIds }
  },
}

export function decodeWrappedViews(raw: unknown): WrappedViews | null {
  if (raw === undefined) return {}
  if (!isObject(raw)) return null
  const views: Record<string, string | null> = {}
  for (const [week, openedAt] of Object.entries(raw)) {
    if (!isWrappedWeekId(week) || (openedAt !== null &&
        (!isIsoTimestamp(openedAt) || new Date(openedAt).toISOString() !== openedAt))) return null
    views[week] = openedAt
  }
  return views
}
export function hasWrappedViewMarker(raw: unknown, weekId: string): boolean {
  if (!isObject(raw) || !Object.hasOwn(raw, weekId)) return false
  const openedAt = raw[weekId]
  return openedAt === null || (isIsoTimestamp(openedAt) && new Date(openedAt).toISOString() === openedAt)
}

export function decodeCompletedWeekViews(raw: unknown): WrappedViews | null {
  const views = decodeWrappedViews(raw)
  return views && Object.entries(views).every(([week, at]) => usesCompletedWrappedSessions(week) && at !== null) ? views : null
}

function canonicalUtc(value: unknown): number {
  return isIsoTimestamp(value) && new Date(value).toISOString() === value ? Date.parse(value) : NaN
}

function decodeMemberships(raw: unknown): MembershipHistory {
  const memberships = new Map<string, StudyWindow[]>()
  if (!isObject(raw)) return memberships
  for (const [login, history] of Object.entries(raw).sort(([first], [second]) => first.localeCompare(second, 'en'))) {
    if (!isLogin(login) || login !== login.toLowerCase() || !Array.isArray(history)) continue
    const periods = history.flatMap((period: unknown) => {
      if (!isObject(period)) return []
      const start = canonicalUtc(period.joinedAt)
      const end = period.leftAt === undefined ? Infinity : canonicalUtc(period.leftAt)
      return start < end ? [{ start, end }] : []
    }).sort((first, second) => first.start - second.start)
    if (periods.length === history.length && periods.length && periods.every(({ start }, index) => index === 0 || periods[index - 1]!.end <= start)) {
      memberships.set(login, periods)
    }
  }
  return memberships
}

function decodeAwardWinners(raw: unknown): Readonly<Record<string, readonly string[]>> {
  return isObject(raw) ? Object.fromEntries(Object.entries(raw).flatMap(([id, logins]) =>
    isWrappedWeekId(id) && isStringArray(logins) ? [[id, [...new Set(logins.filter((login) => isLogin(login) && login === login.toLowerCase()))]] as const] : []))
    : {}
}

export function decodeWrappedAwardFile(raw: unknown, workspaceId?: string): {
  raw: Record<string, unknown>
  weeks: WrappedAwardLedger
  completedWeekAwards: WrappedAwardLedger
  babbelaarWords: BabbelaarWordConfirmations
  nightOwlOvernight: Readonly<Record<string, readonly string[]>>
  comebackWinners: ComebackConfirmations
  memberships: MembershipHistory
  membershipRevision: string
  confirmed: WrappedAwardLedger
} | null {
  if (!isObject(raw) || !isObject(raw.weeks)) return null
  for (const [id, week] of Object.entries(raw.weeks)) {
    if (!isWrappedWeekId(id) || !isObject(week)) return null
    for (const [login, awards] of Object.entries(week)) {
      if (!isLogin(login) || login !== login.toLowerCase() || !isStringArray(awards)) return null
    }
  }
  const weeks = raw.weeks as WrappedAwardLedger
  // Blobs written by clients with the former session rules remain readable,
  // but do not confirm trophies for the new calculation.
  const completedWeekAwards: WrappedAwardLedger = isObject(raw.completedWeekAwards)
    ? Object.fromEntries(Object.entries(raw.completedWeekAwards).flatMap(([id, week]) => {
      if (!isWrappedWeekId(id) || !usesCompletedWrappedSessions(id) || !isObject(week)) return []
      const members = Object.entries(week).flatMap(([login, awards]) =>
        isLogin(login) && login === login.toLowerCase() && isStringArray(awards) ? [[login, awards] as const] : [])
      return [[id, Object.fromEntries(members)] as const]
    }))
    : {}
  const babbelaarWords = decodeAwardWinners(raw.babbelaarWords)
  const nightOwlOvernight = decodeAwardWinners(raw.nightOwlOvernight)
  const comebackWinners: ComebackConfirmations = isObject(raw.comebackWinners)
    ? Object.fromEntries(Object.entries(raw.comebackWinners).flatMap(([id, result]) => {
      if (!isWrappedWeekId(id) || !isObject(result)) return []
      const winners = Object.fromEntries(Object.entries(result).flatMap(([login, window]) => {
        if (!isLogin(login) || login !== login.toLowerCase() || !isObject(window)) return []
        const start = canonicalUtc(window.start)
        const end = canonicalUtc(window.end)
        const zone = typeof window.zone === 'string' && isValidZone(window.zone) ? window.zone : undefined
        return start < end ? [[login, { start, end, ...(zone && { zone }) }] as const] : []
      }))
      return [[id, winners] as const]
    }))
    : {}
  const memberships = decodeMemberships(raw.memberships)
  const legacyWeeks = Object.fromEntries(Object.entries(weeks).filter(([id]) => !usesCompletedWrappedSessions(id)))
  const legacyBabbelaar = Object.fromEntries(Object.entries(babbelaarWords).filter(([id]) => !usesCompletedWrappedSessions(id)))
  // A previous client may still publish Babbelaar every week. Preserve those raw
  // fields for compatibility, but only expose the category selected for this workspace.
  const selectedWeeks = Object.fromEntries(Object.entries(completedWeekAwards).map(([id, week]) => {
    const selected = poolAward(id, workspaceId)
    return [id, Object.fromEntries(Object.entries(week).map(([login, awards]) => [login,
      awards.filter(award => (award !== 'babbelaar' && award !== 'nineToFive') || award === selected)]))]
  }))
  const completed = confirmedAwardsForRule(selectedWeeks, nightOwlOvernight, 'nightOwl', FIRST_OVERNIGHT_NIGHT_OWL_WEEK_ID)
  return { raw, weeks, completedWeekAwards, babbelaarWords, nightOwlOvernight, comebackWinners, memberships, membershipRevision: JSON.stringify([...memberships]),
    confirmed: confirmedComebacks({ ...confirmedWrappedAwards(legacyWeeks, legacyBabbelaar), ...completed }, comebackWinners, memberships) }
}

/**
 * Fields shared by entries and timers. Optional extras such as `issueRef` are not checked here:
 * a malformed value must not hide tracked time, so it stays in the record (and is written back
 * unchanged) while the UI ignores it (`isIssueRef` before showing or linking).
 */
function hasTrackedFields(v: Record<string, unknown>, login: string | null): boolean {
  return (
    isNonEmptyString(v.id) &&
    isLogin(v.login) &&
    (login === null || v.login === login) &&
    isIsoTimestamp(v.start) &&
    isString(v.description) &&
    (v.projectId === null || isString(v.projectId)) &&
    isStringArray(v.tagIds)
  )
}

export function isTimeEntry(value: unknown, login: string | null = null): value is TimeEntry {
  return (
    isObject(value) &&
    hasTrackedFields(value, login) &&
    isIsoTimestamp(value.end) &&
    Date.parse(value.end) >= Date.parse(value.start as string) &&
    // Bookkeeping only (compared as strings to pick the newest copy), so any string is accepted.
    isString(value.createdAt) &&
    isString(value.updatedAt) &&
    (value.stoppedBy === undefined || isLogin(value.stoppedBy)) &&
    (value.addedBy === undefined || isLogin(value.addedBy))
  )
}

export function isRunningTimer(value: unknown, login: string | null = null): value is RunningTimer {
  return isObject(value) && hasTrackedFields(value, login)
}

/** The login a data file belongs to, from its path; null for other paths. */
export function ownerOfPath(path: string): string | null {
  return ENTRY_PATH.exec(path)?.[1] ?? TIMER_PATH.exec(path)?.[1] ?? null
}

function split<T>(items: unknown[], valid: (item: unknown) => item is T): { ok: T[]; bad: unknown[] } {
  const ok: T[] = []
  const bad: unknown[] = []
  for (const item of items) (valid(item) ? ok : bad).push(item)
  return { ok, bad }
}

// ---- entries/<login>/<YYYY-MM>.json ---------------------------------------

export const entriesCodec: Codec<TimeEntry[], unknown[]> = {
  decode(raw, path) {
    if (!Array.isArray(raw)) return { value: [], rest: [], issues: 0, unreadable: true }
    const login = ownerOfPath(path)
    const { ok, bad } = split(raw, (e): e is TimeEntry => isTimeEntry(e, login))
    return { value: ok, rest: bad, issues: bad.length, unreadable: false }
  },
  // Invalid records go after the valid ones, in their original order.
  encode: (value, rest) => [...value, ...rest],
}

// ---- timers/<login>.json ----------------------------------------------------

export const timerCodec: Codec<RunningTimer | null, null> = {
  decode(raw, path) {
    if (raw === null) return { value: null, rest: null, issues: 0, unreadable: false }
    const ok = isRunningTimer(raw, ownerOfPath(path))
    // An invalid timer counts as "no timer"; starting or stopping one replaces it.
    return { value: ok ? raw : null, rest: null, issues: ok ? 0 : 1, unreadable: false }
  },
  encode: (value) => value,
}

// ---- workspace.json ---------------------------------------------------------

interface WorkspaceRest {
  projects: unknown[]
  tags: unknown[]
  /** Unknown top-level keys and an invalid `timeZone` or `markAiEntries`, kept as they are. */
  other: Record<string, unknown>
}

function isProjectShape(v: unknown): v is Record<string, unknown> & { id: string; name: string } {
  return isObject(v) && isNonEmptyString(v.id) && isString(v.name) && typeof v.archived === 'boolean'
}

function isTag(v: unknown): v is Tag {
  return isObject(v) && isNonEmptyString(v.id) && isString(v.name) && typeof v.archived === 'boolean'
}

function isStudyAssignments(value: unknown): value is StudyAssignments {
  return isObject(value) && isStringArray(value.sharedProjectIds) &&
    Array.isArray(value.groups) && value.groups.every((group: unknown) =>
      isObject(group) && isNonEmptyString(group.id) && isNonEmptyString(group.name) &&
      Array.isArray(group.members) && group.members.every(isLogin) && isStringArray(group.projectIds),
    ) && Array.isArray(value.direct) && value.direct.every((assignment: unknown) =>
      isObject(assignment) && isLogin(assignment.login) && isStringArray(assignment.projectIds),
    )
}

export const workspaceCodec: Codec<Workspace, WorkspaceRest> = {
  decode(raw) {
    const empty = { value: EMPTY_WORKSPACE, rest: { projects: [], tags: [], other: {} } }
    if (!isObject(raw)) return { ...empty, issues: 0, unreadable: true }
    const { projects = [], tags = [], timeZone, markAiEntries, study, ...other } = raw
    if (!Array.isArray(projects) || !Array.isArray(tags)) return { ...empty, issues: 0, unreadable: true }
    const p = split(projects, isProjectShape)
    const t = split(tags, isTag)
    // A bad color, repository list or board is harmless to repair (it is saved on the next workspace write).
    let repaired = 0
    const fixed = p.ok.map((x) => {
      const project = { ...x, color: isHexColor(x.color) ? x.color : PROJECT_COLORS[0] } as Project
      if (!isHexColor(x.color)) repaired++
      if (x.repos !== undefined) {
        const repos = cleanRepos(x.repos)
        if (!Array.isArray(x.repos) || repos.length !== x.repos.length) repaired++
        project.repos = repos
      }
      if (x.board !== undefined && !isBoardRef(x.board)) {
        delete project.board
        repaired++
      }
      return project
    })
    const zoneOk = isValidZone(timeZone)
    const markOk = typeof markAiEntries === 'boolean'
    const studyOk = isStudyAssignments(study)
    return {
      value: {
        projects: fixed,
        tags: t.ok,
        ...(zoneOk ? { timeZone } : {}),
        ...(markAiEntries === true ? { markAiEntries } : {}),
        ...(studyOk ? { study } : {}),
      },
      rest: {
        projects: p.bad,
        tags: t.bad,
        other: {
          ...other,
          ...(zoneOk || timeZone === undefined ? {} : { timeZone }),
          ...(markOk || markAiEntries === undefined ? {} : { markAiEntries }),
          ...(studyOk || study === undefined ? {} : { study }),
        },
      },
      issues:
        p.bad.length +
        t.bad.length +
        repaired +
        (zoneOk || timeZone === undefined ? 0 : 1) +
        (markOk || markAiEntries === undefined ? 0 : 1) +
        (studyOk || study === undefined ? 0 : 1),
      unreadable: false,
    }
  },
  encode: (value, rest) => ({
    ...rest.other,
    projects: [...value.projects, ...rest.projects],
    tags: [...value.tags, ...rest.tags],
    ...(value.timeZone ? { timeZone: value.timeZone } : {}),
    ...(value.markAiEntries ? { markAiEntries: true } : {}),
    ...(value.study ? { study: value.study } : {}),
  }),
}

// ---- roles.json -------------------------------------------------------------

export const rolesCodec: Codec<RolesFile, Record<string, unknown>> = {
  decode(raw) {
    if (!isObject(raw)) return { value: { roles: {} }, rest: {}, issues: 0, unreadable: true }
    const map = isObject(raw.roles) ? raw.roles : {}
    const roles: Record<string, Role> = {}
    const rest: Record<string, unknown> = {}
    for (const [login, role] of Object.entries(map)) {
      if (isLogin(login) && isRole(role)) roles[login] = role
      else rest[login] = role
    }
    return { value: { roles }, rest, issues: Object.keys(rest).length, unreadable: false }
  },
  // A role assigned by the app replaces an invalid value for the same login.
  encode: (value, rest) => ({ roles: { ...rest, ...value.roles } }),
}

// ---- tracker.json -----------------------------------------------------------

export const metaCodec: Codec<TrackerMeta, null> = {
  decode(raw) {
    const ok =
      isObject(raw) &&
      Number.isInteger(raw.schemaVersion) &&
      (raw.schemaVersion as number) >= 1 &&
      isString(raw.createdAt)
    return ok
      ? { value: raw as unknown as TrackerMeta, rest: null, issues: 0, unreadable: false }
      : // Treated like data from a newer app version: read-only.
        { value: { schemaVersion: Number.MAX_SAFE_INTEGER, createdAt: '' }, rest: null, issues: 0, unreadable: true }
  },
  encode: (value) => value,
}
