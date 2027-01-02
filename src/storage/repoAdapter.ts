import { validExam, type ExamChange } from '../domain/exams'
import { newId } from '../domain/ids'
import { displayNameKey, normalizeDisplayName } from '../domain/displayName'
import { isSuggestionReaction, suggestionDescriptionMax, suggestionNameMax, type FeatureSuggestion, type SuggestionReaction } from '../domain/featureSuggestions'
import { accessFor, can, isRole, type Action } from '../domain/permissions'
import { isProjectAllowed } from '../domain/study'
import { monthKey, monthKeysInRange } from '../domain/month'
import { durationMs, formatHM, MAX_ENTRY_MS } from '../domain/time'
import { dateKey } from '../domain/zoned'
import { browserZone, isValidZone, reportsUtc } from '../domain/zoneNames'
import { publishedStudyWeek, usesCompletedWrappedSessions, WRAPPED_RECOVERY_WEEK_ID, wrappedOpeningProof, wrappedTimerSignature, wrappedWeekFromId, wrappedWeekId, type WrappedOpeningProof, type WrappedViews, type WrappedWeek } from '../domain/wrappedWeek'
import { FIRST_OVERNIGHT_NIGHT_OWL_WEEK_ID, FIRST_WORDS_AND_DOORZETTER_WEEK_ID, WRAPPED_AWARDS } from '../domain/wrappedAwardIds'
import { eligibleForComeback, FIRST_COMEBACK_MEMBERSHIP_WEEK, type MembershipHistory } from '../domain/comeback'
import { addWrappedAwards, type WrappedAwardLedger } from '../domain/lifetimeTrophies'
import type { WrappedAward } from '../domain/weeklyWrapped'
import {
  EMPTY_WORKSPACE,
  SCHEMA_VERSION,
  type Access,
  type BackupFile,
  type DateRange,
  type Member,
  type Role,
  type RunningTimer,
  type TimeEntry,
  type TrackerMeta,
  type Workspace,
} from '../domain/types'
import { isStorageError, StorageError } from './errors'
import { planProjectDeletion } from './projectDeletion'
import type {
  DataProblem,
  FeatureSuggestionsSnapshot,
  FileStore,
  Identity,
  ImportData,
  PersonalPreferences,
  ProjectDeletionPreview,
  ReassignOptions,
  StorageAdapter,
  StudyHistorySnapshot,
  StudyTimerSnapshot,
  TeamRoles,
  TimerFields,
  TimerPatch,
  TimerStopOptions,
  TimerTarget,
  WrappedAnalyticsSnapshot,
  WrappedTrophySnapshot,
} from './types'
import {
  decodeCompletedWeekViews,
  decodeWrappedAwardFile,
  decodeWrappedViews,
  entriesCodec,
  featureSuggestionsCodec,
  hasWrappedViewMarker,
  isIsoTimestamp,
  isLogin,
  isObject,
  metaCodec,
  ownerOfPath,
  projectFavoritesCodec,
  rolesCodec,
  timerCodec,
  workspaceCodec,
  type Codec,
} from './validate'

export const PATHS = {
  meta: 'tracker.json',
  workspace: 'workspace.json',
  roles: 'roles.json',
  entries: (login: string, month: string) => `entries/${login}/${month}.json`,
  timer: (login: string) => `timers/${login}.json`,
  preferences: (login: string) => `preferences/${login.toLowerCase()}.json`,
  displayNames: 'preferences/workspace/display-names.json',
  featureSuggestions: 'suggestions.json',
  wrappedAwards: 'wrapped/awards.json',
}

const ENTRY_PATH = /^entries\/([^/]+)\/(\d{4}-\d{2})\.json$/

const timerRevision = (files: Map<string, string>) =>
  JSON.stringify([...files].filter(([path]) => isTimerPath(path)).sort(([first], [second]) => first.localeCompare(second)))

const sameWrappedInputs = (first: Map<string, string>, second: Map<string, string>, includeTimers = true) => {
  const changed = (source: Map<string, string>, target: Map<string, string>) => [...source].some(([path, version]) =>
    (isEntryPath(path) || (includeTimers && isTimerPath(path))) && target.get(path) !== version)
  return first === second || (!changed(first, second) && !changed(second, first))
}
const wrappedEntrySignature = (entries: readonly TimeEntry[], end: number) => JSON.stringify(entries
  .filter((entry) => Date.parse(entry.start) < end)
  .map(({ login, id, start, end, projectId, description }) => JSON.stringify([login, id, start, end, projectId, description])).sort())
const includesCorrectedComeback = (weekId: string, awards: readonly WrappedAward[]) =>
  weekId >= FIRST_COMEBACK_MEMBERSHIP_WEEK && awards.some(({ id }) => id === 'comeback')
const emptyMemberships: MembershipHistory = new Map()

function assertEntryTimes({ start, end }: TimeEntry): void {
  const valid = (time: string) => isIsoTimestamp(time) &&
    new Date(`${time.slice(0, 10)}T00:00:00.000Z`).toISOString().slice(0, 10) === time.slice(0, 10)
  if (!valid(start) || !valid(end) || durationMs(start, end) <= 0) {
    throw new StorageError('invalid', 'Entry must have valid times and end after it starts')
  }
}

function assertTimerTime(time: Date): void {
  if (!Number.isFinite(time.getTime()) || time.getTime() > Date.now()) {
    throw new StorageError('invalid', 'Timer times must be valid and cannot be in the future')
  }
}
const TIMER_PATH = /^timers\/([^/]+)\.json$/

/** Entry or timer files whose owner login is valid; anything else in the repository is ignored. */
function isEntryPath(path: string): boolean {
  return ENTRY_PATH.test(path) && isLogin(ownerOfPath(path))
}
function isTimerPath(path: string): boolean {
  return TIMER_PATH.test(path) && isLogin(ownerOfPath(path))
}

/** A copy without the team settings, which only their own methods change. */
function withoutTeamSettings<T extends { timeZone?: unknown; markAiEntries?: unknown }>(
  ws: T,
): Omit<T, 'timeZone' | 'markAiEntries'> {
  const copy = { ...ws }
  delete copy.timeZone
  delete copy.markAiEntries
  return copy
}

/** The stored team settings of `ws`, to put back after a projects-and-tags update. */
function teamSettings(ws: Workspace | null): Pick<Workspace, 'timeZone' | 'markAiEntries'> {
  return {
    ...(ws?.timeZone ? { timeZone: ws.timeZone } : {}),
    ...(ws?.markAiEntries ? { markAiEntries: true } : {}),
  }
}

/**
 * Passes every write through to `store` with the commit message ending in `(via <client>)`,
 * so commits made by an AI assistant can be told apart in the history.
 */
function viaClient(store: FileStore, client: string): FileStore {
  const via = (message: string) => `${message} (via ${client})`
  return {
    listFiles: (fresh) => store.listFiles(fresh),
    listFilesAtCurrentHead: () => store.listFilesAtCurrentHead?.() ?? store.listFiles(true),
    listTimerFiles: () => store.listTimerFiles?.() ?? store.listFiles(),
    getObservedTimerVersion: (files) => store.getObservedTimerVersion?.(files),
    read: (path, snapshot) => store.read(path, snapshot),
    write: (path, fn, message, onCommit) => store.write(path, fn, via(message), onCommit),
    writeMany: (files, message, prepare, onConflict, observedTimerVersion) =>
      store.writeMany(files, via(message), prepare, onConflict, observedTimerVersion),
    invalidate: () => store.invalidate(),
  }
}

export interface RepoAdapterOptions {
  /** Server-side totals from older completed weeks, when only recent sessions are loaded. */
  priorRecords?: ReadonlyMap<string, number>
  wrappedWorkspaceId?: () => string
  /**
   * Name of the AI assistant writing through this adapter (MCP `clientInfo.name`). Every commit
   * names it, and new entries record it in `addedVia` while the team marks AI entries.
   */
  client?: string
}

function quote(s: string): string {
  const t = s.trim().replace(/\s+/g, ' ')
  return t ? `"${t.length > 60 ? `${t.slice(0, 57)}...` : t}"` : '(no description)'
}

/** Keeps one version per id, preferring the most recently updated (covers a month move in progress). */
function dedupe(entries: TimeEntry[]): TimeEntry[] {
  const byId = new Map<string, TimeEntry>()
  for (const e of entries) {
    const prev = byId.get(e.id)
    if (!prev || prev.updatedAt < e.updatedAt) byId.set(e.id, e)
  }
  return [...byId.values()]
}

/**
 * Storage adapter implementing the data layout on top of any FileStore
 * (GitHub repository in production, in-memory for tests and the demo).
 */
export class RepoAdapter implements StorageAdapter {
  readOnly = false
  private me: Member | null = null
  private readonly problems = new Map<string, DataProblem>()
  private readonly decoded = new Map<string, { version: string; pending: Promise<unknown> }>()
  private history?: { versions: Map<string, string>; pending: Promise<TimeEntry[]> }
  private studyHistorySnapshot?: StudyHistorySnapshot & { files: Map<string, string>; historyRevision: number }
  private studyTimerSnapshot?: StudyTimerSnapshot & { files: Map<string, string> }
  private readonly observedTimerVersions = new Map<string, string>()
  private studyMemberLogins?: ReadonlySet<string>
  private studyRosterVerified = false
  private studyRosterRevision = 0
  private wrappedAwardFile?: { version: string; decoded: Promise<ReturnType<typeof decodeWrappedAwardFile>> }
  private wrappedMemberships = { revision: '[]', history: emptyMemberships }
  private deletion?: { plan?: Awaited<ReturnType<typeof planProjectDeletion>> }

  private readonly store: FileStore
  private readonly priorRecords?: ReadonlyMap<string, number>
  private readonly workspaceIdentity?: () => string
  get wrappedWorkspaceId() { return this.workspaceIdentity?.() }
  private readonly client: string | undefined

  constructor(
    private readonly baseStore: FileStore,
    private readonly identity: Identity,
    opts: RepoAdapterOptions = {},
  ) {
    this.priorRecords = opts.priorRecords
    this.workspaceIdentity = opts.wrappedWorkspaceId
    this.client = opts.client
    this.store = opts.client ? viaClient(baseStore, opts.client) : baseStore
  }

  /**
   * An adapter that writes as the AI assistant `client` over the same store and identity, so it
   * shares the caches of this one (the web app's browser AI tools use it next to the UI's adapter).
   */
  withClient(client: string): RepoAdapter {
    const other = new RepoAdapter(this.baseStore, this.identity, { client, wrappedWorkspaceId: this.workspaceIdentity })
    other.readOnly = this.readOnly
    return other
  }

  dataProblems(): DataProblem[] {
    return [...this.problems.values()].sort((a, b) => a.path.localeCompare(b.path))
  }

  /**
   * Reads and validates one data file (repository content is untrusted: any member with push
   * access can write anything). Invalid content never throws; it is recorded as a data problem
   * and only the valid part is returned.
   */
  private async readFile<T, R>(
    path: string,
    codec: Codec<T, R>,
    snapshot?: Map<string, string>,
  ): Promise<T | null> {
    const files = snapshot ?? (await this.store.listFiles())
    const version = files.get(path)
    if (version === undefined) {
      this.decoded.delete(path)
      this.problems.delete(path)
      return null
    }
    const cached = this.decoded.get(path)
    if (cached?.version === version) return cached.pending as Promise<T | null>
    const pending = this.decodeFile(path, codec, files, version)
    const cachedRead = { version, pending }
    this.decoded.set(path, cachedRead)
    try {
      return await pending
    } catch (error) {
      if (this.decoded.get(path) === cachedRead) this.decoded.delete(path)
      throw error
    }
  }

  private async decodeFile<T, R>(path: string, codec: Codec<T, R>, files: Map<string, string>, version: string) {
    let raw: unknown
    try {
      raw = await this.store.read<unknown>(path, files)
    } catch (e) {
      if (!isStorageError(e, 'corruptData')) throw e
      raw = undefined // invalid JSON or too large: decodes as unreadable
    }
    const d = codec.decode(raw, path)
    if (this.decoded.get(path)?.version === version) {
      if (d.unreadable || d.issues > 0) {
        this.problems.set(path, { path, version, kind: d.unreadable ? 'unreadable' : 'records' })
      } else {
        this.problems.delete(path)
      }
    }
    return d.value
  }

  /**
   * Conflict-safe write of one data file through its codec: `fn` sees only the valid content,
   * and records that failed validation are written back unchanged. An unreadable file is
   * never overwritten.
   */
  private async writeFile<T, R>(
    path: string,
    codec: Codec<T, R>,
    fn: (current: T | null) => T,
    message: string,
    strict = false,
    onCommit?: (version: string) => void,
  ): Promise<T> {
    let result!: T
    await this.store.write<unknown>(
      path,
      (raw) => {
        if (raw === null) return (result = fn(null))
        const d = codec.decode(raw, path)
        if (d.unreadable || (strict && d.issues > 0)) throw new StorageError('corruptData', `${path} cannot be safely updated`, { path })
        result = fn(d.value)
        return codec.encode(result, d.rest)
      },
      message,
      onCommit,
    )
    return result
  }

  async init(): Promise<void> {
    await this.identity.verifyWorkspace?.()
    const meta = await this.readFile(PATHS.meta, metaCodec)
    if (meta && meta.schemaVersion > SCHEMA_VERSION) {
      this.readOnly = true
      return
    }
    if (!meta) {
      await this.store.write<TrackerMeta>(
        PATHS.meta,
        (cur) => cur ?? { schemaVersion: SCHEMA_VERSION, createdAt: new Date().toISOString() },
        'init: create tracker.json',
      )
    }
    if (!(await this.store.listFiles()).has(PATHS.workspace)) {
      // The creator's zone becomes the team zone, unless the browser hides it behind UTC.
      const zone = browserZone()
      const initial: Workspace = reportsUtc(zone)
        ? EMPTY_WORKSPACE
        : { ...EMPTY_WORKSPACE, timeZone: zone }
      await this.store.write<Workspace>(
        PATHS.workspace,
        (cur) => cur ?? initial,
        'init: create workspace.json',
      )
    }
  }

  async getCurrentUser(): Promise<Member> {
    this.me ??= await this.identity.getCurrentUser()
    return this.me
  }

  private async preferenceOwner() {
    const { login } = await this.getCurrentUser()
    if (!isLogin(login)) throw new StorageError('invalid', 'Invalid preference owner')
    return login
  }

  private async readProjectFavorites(path: string, files?: Map<string, string>) {
    const snapshot = files ?? await this.store.listFiles()
    if (!snapshot.has(path)) {
      const raw: Record<string, unknown> = { favoriteProjectIds: [] }
      return { value: [], rest: {}, raw }
    }
    const raw = await this.store.read<unknown>(path, snapshot)
    const decoded = projectFavoritesCodec.decode(raw, path)
    if (decoded.unreadable) throw new StorageError('corruptData', 'Personal preferences cannot be read', { path })
    return { ...decoded, raw: raw as Record<string, unknown> }
  }

  async getProjectFavorites(): Promise<string[]> {
    const { value } = await this.readProjectFavorites(PATHS.preferences(await this.preferenceOwner()))
    return [...value]
  }

  async getPersonalPreferences(refresh = false): Promise<PersonalPreferences> {
    const path = PATHS.preferences(await this.preferenceOwner())
    const files = refresh ? await (this.store.listFilesAtCurrentHead?.() ?? this.store.listFiles(true)) : undefined
    const { value, raw } = await this.readProjectFavorites(path, files)
    return { favoriteProjectIds: [...value], wrappedViews: decodeWrappedViews(raw.wrappedViews),
      ...(Object.hasOwn(raw, 'completedWeekViews') && { completedWeekViews: decodeCompletedWeekViews(raw.completedWeekViews) }) }
  }

  private async displayNameFile(files: Map<string, string>) {
    const path = PATHS.displayNames
    if (!files.has(path)) return { raw: {}, names: {} } as { raw: Record<string, unknown>; names: Record<string, unknown> }
    const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
    const raw = await this.store.read<unknown>(path, files)
    if (!record(raw) || (Object.hasOwn(raw, 'names') && !record(raw.names))) {
      throw new StorageError('corruptData', 'Display names cannot be read', { path })
    }
    return { raw, names: (raw.names ?? {}) as Record<string, unknown> }
  }

  private async displayNamesAt(files: Map<string, string>) {
    try {
      const { names } = await this.displayNameFile(files)
      return new Map(Object.entries(names).flatMap(([login, raw]) => {
        const name = normalizeDisplayName(raw)
        return isLogin(login) && name ? [[login.toLowerCase(), name] as const] : []
      }))
    } catch (error) {
      if (!isStorageError(error, 'corruptData')) throw error
      return new Map<string, string>()
    }
  }

  async setDisplayName(name: string | null, target?: string): Promise<string | null> {
    const me = (await this.assertWritable()).login.toLowerCase()
    const login = target?.toLowerCase() ?? me
    if (!isLogin(login)) throw new StorageError('invalid', 'Invalid workspace member')
    const displayName = name === null ? null : normalizeDisplayName(name)
    if (displayName === undefined) throw new StorageError('invalid', 'Use 1–40 letters, numbers, spaces or simple punctuation')
    const path = PATHS.displayNames
    const writes = new Map<string, unknown>()
    await this.store.writeMany(writes, 'preferences: update display name', async (snapshot) => {
      writes.clear()
      if (login !== me && !await this.identity.isAdmin(true)) throw new StorageError('forbidden')
      const [files, collaborators] = await Promise.all([
        snapshot(), displayName || login !== me ? this.identity.listCollaborators({ all: true }) : null,
        login === me ? this.identity.verifyWorkspace?.(true) : undefined,
      ])
      if (!collaborators && (displayName || login !== me)) throw new StorageError('forbidden', 'Workspace membership could not be verified')
      const members = new Set([me, ...(collaborators ?? []).map((member) => member.login.toLowerCase())])
      if (!members.has(login)) throw new StorageError('forbidden', 'Target is not a verified workspace member')
      const { raw, names } = await this.displayNameFile(files)
      if (displayName) {
        const key = displayNameKey(displayName)
        const known = new Set([...members, ...[...files.keys()].filter(isEntryPath).map(ownerOfPath),
          ...[...files.keys()].filter(isTimerPath).map(ownerOfPath)])
        const others = [...known].filter((other): other is string => other !== null && other.toLowerCase() !== login)
        if (others.some((other) => displayNameKey(other) === key) ||
          Object.entries(names).some(([other, value]) => {
            const existing = normalizeDisplayName(value)
            return other.toLowerCase() !== login && existing && displayNameKey(existing) === key
          })) {
          throw new StorageError('invalid', 'That name is already associated with another member')
        }
      }
      if (displayName === null ? !Object.hasOwn(names, login) : names[login] === displayName) return
      const updated = { ...names }
      if (displayName === null) delete updated[login]
      else updated[login] = displayName
      writes.set(path, { ...raw, names: updated })
    })
    return displayName
  }

  private async wrappedWorkspaceZone(files: Map<string, string>) {
    const decoded = workspaceCodec.decode(await this.store.read<unknown>(PATHS.workspace, files), PATHS.workspace)
    if (decoded.unreadable) throw new StorageError('corruptData', 'Workspace time zone cannot be read', { path: PATHS.workspace })
    return decoded.value.timeZone ?? 'UTC'
  }

  async recordWrappedViews(views: WrappedViews, proof?: WrappedOpeningProof): Promise<WrappedViews> {
    if (this.readOnly) throw new StorageError('readOnly')
    if (proof) return this.recordCompletedWeekView(views, proof)
    const submitted = decodeWrappedViews(views)
    const records = submitted && Object.entries(submitted)
    const now = Date.now()
    if (!records?.length || records.length > 32 || records.some(([id, time]) =>
      usesCompletedWrappedSessions(id) || (time !== null && Date.parse(time) > now))) {
      throw new StorageError('invalid', 'Invalid Wrapped opening records')
    }
    const path = PATHS.preferences(await this.preferenceOwner())
    await this.identity.verifyWorkspace?.(true)
    const writes = new Map<string, unknown>()
    let result: WrappedViews = {}
    let evidence: { files: Map<string, string>; zone: string; week: WrappedWeek; awards: readonly WrappedAward[];
      rosterRevision: number; membershipRevision?: string } | undefined
    await this.store.writeMany(writes, 'preferences: record Weekly Wrapped openings', async (snapshot) => {
      writes.clear()
      const files = await snapshot()
      const zone = await this.wrappedWorkspaceZone(files)
      const latest = wrappedWeekId(publishedStudyWeek(now, zone))
      if (records.some(([id]) => id > latest)) throw new StorageError('invalid', 'This Wrapped week has not been published')
      const { raw } = await this.readProjectFavorites(path, files)
      const stored = decodeWrappedViews(raw.wrappedViews)
      if (!stored) throw new StorageError('corruptData', 'Wrapped openings cannot be read', { path })
      const missing = records.filter(([id]) => !Object.hasOwn(stored, id))
      result = missing.length ? { ...stored, ...Object.fromEntries(missing) } : stored
      if (missing.length) writes.set(path, { ...raw, wrappedViews: result })
      if (!records.some(([id]) => id === latest)) return
      const observedAt = Date.now()
      const week = publishedStudyWeek(observedAt, zone)
      if (wrappedWeekId(week) === latest) {
        const roster = this.studyMemberLogins
        const rosterVerified = this.studyRosterVerified
        const rosterRevision = this.studyRosterRevision
        const [entries, timers, ledger] = await Promise.all([this.entriesAt(files), this.timersAt(files),
          latest >= FIRST_COMEBACK_MEMBERSHIP_WEEK ? this.readWrappedAwardFile(files) : undefined])
        if (this.hasWrappedInputProblems()) return
        const { weeklyWrappedAwards } = await import('../domain/weeklyWrapped')
        const memberships = ledger?.memberships
        const awards = weeklyWrappedAwards({ workspaceId: this.wrappedWorkspaceId, entries, timers, week, zone, now: observedAt, verified: true, eligibleMembers: roster,
          memberships: rosterVerified ? memberships : undefined })
          .filter(({ id }) => id !== 'doorzetter' || roster !== undefined)
          .filter(({ winner }) => PATHS.preferences(winner.login) === path)
        evidence = { files, zone, week, awards, rosterRevision, membershipRevision: ledger?.membershipRevision }
      } else if (!evidence || wrappedWeekId(evidence.week) !== latest || evidence.zone !== zone || !sameWrappedInputs(evidence.files, files)) {
        return
      }
      const rosterAvailable = !includesCorrectedComeback(latest, evidence.awards) || await this.refreshWrappedRoster()
      const awards = rosterAvailable ? evidence.awards : evidence.awards.filter(({ id }) => id !== 'comeback')
      if (awards.length && !await this.stageWrappedAwards(writes, files, evidence.week, zone, awards,
        { revision: evidence.rosterRevision, opening: true, membershipRevision: evidence.membershipRevision })) {
        throw new StorageError('corruptData', 'Wrapped award history cannot be read', { path: PATHS.wrappedAwards })
      }
    })
    return result
  }

  private async recordCompletedWeekView(views: WrappedViews, proof: WrappedOpeningProof): Promise<WrappedViews> {
    const records = Object.entries(decodeCompletedWeekViews(views) ?? {})
    const [weekId, at] = records[0] ?? []
    if (records.length !== 1 || !weekId || !at || Date.parse(at) > Date.now()) {
      throw new StorageError('invalid', 'Invalid verified Wrapped opening')
    }
    const login = (await this.preferenceOwner()).toLowerCase()
    const path = PATHS.preferences(login)
    await this.identity.verifyWorkspace?.(true)
    const writes = new Map<string, unknown>()
    let result: WrappedViews = {}
    await this.store.writeMany(writes, 'preferences: record Weekly Wrapped openings', async (snapshot) => {
      writes.clear()
      const files = await snapshot()
      const { raw } = await this.readProjectFavorites(path, files)
      const stored = decodeCompletedWeekViews(raw.completedWeekViews)
      const legacy = decodeWrappedViews(raw.wrappedViews)
      if (!stored) throw new StorageError('corruptData', 'Verified Wrapped openings cannot be read', { path })
      result = stored
      if (Object.hasOwn(stored, weekId)) return
      const zone = await this.wrappedWorkspaceZone(files)
      const week = wrappedWeekFromId(weekId, zone)!
      if (week.end > publishedStudyWeek(Date.parse(at), zone).end) {
        throw new StorageError('invalid', 'This Wrapped week has not been published')
      }
      if (!await this.refreshWrappedRoster()) throw new StorageError('conflict', 'Wrapped membership is awaiting verification')
      const rosterRevision = this.studyRosterRevision
      const roster = this.studyMemberLogins!
      const [entries, ledger, { verifiedWeeklyWrappedAwards }] = await Promise.all([
        this.entriesAt(files), this.readWrappedAwardFile(files), import('../domain/weeklyWrapped'),
      ])
      if (!ledger || this.hasWrappedInputProblems(false)) throw new StorageError('corruptData', 'Wrapped history cannot be verified')
      const awards = verifiedWeeklyWrappedAwards({ priorRecords: this.priorRecords, workspaceId: this.wrappedWorkspaceId, entries, timers: [], week, zone, now: Date.now(),
        verified: true, eligibleMembers: roster, memberships: ledger.memberships })
      const own = awards?.filter(({ winner }) => winner.login.toLowerCase() === login)
      const expected = wrappedOpeningProof(week, own?.map(({ id }) => id) ?? [])
      if (!own || expected.start !== proof.start || expected.end !== proof.end ||
          expected.awardIds.join(',') !== proof.awardIds.join(',')) {
        throw new StorageError('conflict', 'The verified Wrapped changed before its opening was saved')
      }
      if (own.length && !await this.stageWrappedAwards(writes, files, week, zone, own,
        { revision: rosterRevision, opening: true, membershipRevision: ledger.membershipRevision })) {
        throw new StorageError('conflict', 'Wrapped eligibility changed before the opening was saved')
      }
      if (rosterRevision !== this.studyRosterRevision) throw new StorageError('conflict', 'Wrapped membership changed')
      result = { ...stored, [weekId]: at }
      // Older browsers can read their usual opening record and preserve the
      // additional verification evidence on future preference updates.
      writes.set(path, { ...raw, ...(legacy && !Object.hasOwn(legacy, weekId) && { wrappedViews: { ...legacy, [weekId]: at } }),
        completedWeekViews: result })
    })
    return result
  }

  async getWrappedAnalytics(): Promise<WrappedAnalyticsSnapshot> {
    if (!await this.identity.isAdmin(true)) throw new StorageError('forbidden')
    const [me, collaborators, files] = await Promise.all([
      this.getCurrentUser(), this.identity.listCollaborators({ all: true, writable: true }),
      this.store.listFilesAtCurrentHead?.() ?? this.store.listFiles(true),
    ])
    if (!collaborators) throw new StorageError('unknown', 'Workspace collaborator list unavailable')
    const [zone, displayNames] = await Promise.all([this.wrappedWorkspaceZone(files), this.displayNamesAt(files)])
    const roster = new Map<string, Member>()
    for (const { login, avatarUrl, name } of collaborators) {
      if (isLogin(login)) roster.set(login.toLowerCase(), { login, avatarUrl, ...(name ? { name } : {}) })
    }
    if (!roster.has(me.login.toLowerCase()) && isLogin(me.login)) roster.set(me.login.toLowerCase(), me)
    const members = await Promise.all([...roster.values()].sort((first, second) => first.login.localeCompare(second.login))
      .map(async (member) => {
        const name = displayNames.get(member.login.toLowerCase())
        const person = name ? { ...member, displayName: name } : member
        try {
          const { raw } = await this.readProjectFavorites(PATHS.preferences(member.login), files)
          const legacy = decodeWrappedViews(raw.wrappedViews)
          const completed = decodeCompletedWeekViews(raw.completedWeekViews)
          return { member: person, views: legacy && completed && {
            ...Object.fromEntries(Object.entries(legacy).filter(([id]) => !usesCompletedWrappedSessions(id))), ...completed,
          } }
        } catch (error) {
          if (!isStorageError(error, 'corruptData')) throw error
          return { member: person, views: null }
        }
      }))
    return { zone, members }
  }
  getWrappedTrophyRosterRevision(): number {
    return this.studyRosterRevision
  }

  getWrappedTrophyMembers(): ReadonlySet<string> | undefined {
    return this.studyRosterVerified ? this.studyMemberLogins : undefined
  }
  canShowWrappedTrophies(login: string): boolean {
    const identity = login.toLowerCase()
    return identity === this.me?.login.toLowerCase() || this.studyMemberLogins?.has(identity) === true
  }

  private hasWrappedInputProblems(includeTimers = true) {
    return [...this.problems.keys()].some((path) => path === PATHS.workspace || isEntryPath(path) || (includeTimers && isTimerPath(path)))
  }

  private async currentWrappedAwardSnapshot(now = Date.now(), targetWeekId?: string) {
    const history = this.studyHistorySnapshot
    const timers = this.studyTimerSnapshot
    const roster = this.studyMemberLogins
    const rosterVerified = this.studyRosterVerified
    const rosterRevision = this.studyRosterRevision
    if (!history || !roster) return null
    const { entries, files } = history
    const zone = await this.wrappedWorkspaceZone(files)
    const latest = publishedStudyWeek(now, zone)
    const week = targetWeekId ? wrappedWeekFromId(targetWeekId, zone) : latest
    if (!week || week.end > latest.end) return null
    const weekId = wrappedWeekId(week)
    const completedOnly = usesCompletedWrappedSessions(weekId)
    if ((!completedOnly && !timers) || this.hasWrappedInputProblems(!completedOnly)) return null
    const membershipChecked = weekId >= FIRST_COMEBACK_MEMBERSHIP_WEEK
    if (membershipChecked && !rosterVerified) return null
    const timerSignature = !completedOnly && timers ? wrappedTimerSignature(timers.timers, week.end) : undefined
    if (!completedOnly && timers && history.timerRevision !== timers.timerRevision) {
      const pinned = await this.listWrappedHistoryTimers(history.timerRevision)
      if (!pinned || wrappedTimerSignature(pinned, week.end) !== timerSignature) return null
    }
    const timersCurrent = () => completedOnly || (this.studyTimerSnapshot !== undefined &&
      wrappedTimerSignature(this.studyTimerSnapshot.timers, week.end) === timerSignature &&
      history.timerRevision === this.studyHistorySnapshot?.timerRevision)
    const ledger = membershipChecked ? await this.readWrappedAwardFile(files) : undefined
    if (membershipChecked && !ledger) return null
    const { weeklyWrappedAwards } = await import('../domain/weeklyWrapped')
    const awards = weeklyWrappedAwards({ priorRecords: this.priorRecords, workspaceId: this.wrappedWorkspaceId, entries, timers: completedOnly ? [] : timers!.timers, week, zone, now, verified: true, eligibleMembers: roster,
      memberships: rosterVerified ? ledger?.memberships : undefined })
      .filter(({ winner }) => roster.has(winner.login.toLowerCase()))
    if (rosterRevision !== this.studyRosterRevision || history.historyRevision !== this.studyHistorySnapshot?.historyRevision ||
        !timersCurrent() ||
        (membershipChecked && history.wrappedAwardsRevision !== this.studyHistorySnapshot?.wrappedAwardsRevision)) return null
    return { files, zone, week, weekId, entries, awards, rosterRevision, historyRevision: history.historyRevision,
      membershipRevision: ledger?.membershipRevision, checkedLedgerRevision: membershipChecked ? history.wrappedAwardsRevision : undefined,
      preferenceRevision: history.preferenceRevision, timerSignature, timersCurrent, confirmedWeek: ledger?.confirmed[weekId] }
  }

  private async wrappedAwardViewers(awards: readonly WrappedAward[], files: Map<string, string>, weekId: string) {
    const newAwards = weekId >= FIRST_WORDS_AND_DOORZETTER_WEEK_ID
      ? awards.filter(({ id }) => id === 'doorzetter' || id === 'babbelaar') : []
    // The opening transaction records verified wins. Use the same ledger as Lifetime
    // Trophies, and check preferences when a prior client or provisional opening left no win.
    const ledger = newAwards.length ? (await this.readWrappedAwardFile(files))?.confirmed[weekId] : undefined
    const viewed = new Set(newAwards.flatMap(({ id, winner }) => {
      const login = winner.login.toLowerCase()
      return ledger && Object.hasOwn(ledger, login) && ledger[login]?.includes(id) ? [login] : []
    }))
    const winners = new Set(awards.map(({ winner }) => winner.login.toLowerCase()))
    const opened = await Promise.all([...winners].filter((login) => !viewed.has(login)).map(async (login) => {
      const path = PATHS.preferences(login)
      if (!files.has(path)) return null
      try {
        const raw = await this.store.read<{ wrappedViews?: unknown }>(path, files)
        return hasWrappedViewMarker(raw?.wrappedViews, weekId) ? login : null
      } catch (error) {
        if (!isStorageError(error, 'corruptData')) throw error
        return null
      }
    }))
    for (const login of opened) if (login !== null) viewed.add(login)
    return viewed
  }

  private readWrappedAwardFile(files: Map<string, string>): Promise<ReturnType<typeof decodeWrappedAwardFile>> {
    const version = files.get(PATHS.wrappedAwards)
    if (!version) return Promise.resolve({ raw: {}, weeks: {}, completedWeekAwards: {}, babbelaarWords: {}, nightOwlOvernight: {}, comebackWinners: {}, memberships: emptyMemberships,
      membershipRevision: '[]', confirmed: {} })
    if (this.wrappedAwardFile?.version === version) return this.wrappedAwardFile.decoded
    const decoded = this.store.read<unknown>(PATHS.wrappedAwards, files).then((raw) => {
      const current = decodeWrappedAwardFile(raw, this.wrappedWorkspaceId)
      if (!current) return current
      if (current.membershipRevision === this.wrappedMemberships.revision) {
        return { ...current, memberships: this.wrappedMemberships.history }
      }
      this.wrappedMemberships = { revision: current.membershipRevision, history: current.memberships }
      return current
    }).catch((error: unknown) => {
      if (this.wrappedAwardFile?.version === version) this.wrappedAwardFile = undefined
      if (isStorageError(error, 'corruptData')) return null
      throw error
    })
    this.wrappedAwardFile = { version, decoded }
    return decoded
  }

  async getLifetimeWrappedAwards() {
    return (await this.getWrappedAwardHistory()).awards
  }
  async getWrappedAwardHistory() {
    const files = this.studyHistorySnapshot?.files
    const history = files ? await this.readWrappedAwardFile(files) : undefined
    return { awards: history?.confirmed ?? {}, memberships: history?.memberships, membershipRevision: history?.membershipRevision }
  }

  private async stageWrappedAwards(writes: Map<string, unknown>, files: Map<string, string>, week: WrappedWeek, zone: string, awards: readonly WrappedAward[],
    roster: { revision: number; opening?: boolean; membershipRevision?: string }) {
    if (!awards.length) return
    const weekId = wrappedWeekId(week)
    const completedOnly = usesCompletedWrappedSessions(weekId)
    const current = await this.readWrappedAwardFile(files)
    if (!current) return
    if (roster.revision !== this.studyRosterRevision) {
      if (!roster.opening || completedOnly) return
      awards = awards.filter(({ id }) => id !== 'doorzetter' && !(id === 'comeback' && weekId >= FIRST_COMEBACK_MEMBERSHIP_WEEK))
    }
    if (includesCorrectedComeback(weekId, awards) && roster.membershipRevision !== current.membershipRevision) {
      if (!roster.opening || completedOnly) return
      awards = awards.filter(({ id }) => id !== 'comeback')
    }
    // A prior client can record an opening without knowing this category.
    // Once confirmed, a history edit must not grant a second recipient the same trophy.
    if (Object.values(current.confirmed[weekId] ?? {}).some(ids => ids.includes('nineToFive'))) {
      awards = awards.filter(({ id }) => id !== 'nineToFive')
    }
    const wordWinner = weekId >= FIRST_WORDS_AND_DOORZETTER_WEEK_ID
      ? awards.find(({ id }) => id === 'babbelaar')?.winner.login.toLowerCase()
      : undefined
    const comebackWinner = weekId >= FIRST_COMEBACK_MEMBERSHIP_WEEK ? awards.find(({ id }) => id === 'comeback')?.winner.login.toLowerCase() : undefined
    const overnightWinner = weekId >= FIRST_OVERNIGHT_NIGHT_OWL_WEEK_ID
      ? awards.find(({ id }) => id === 'nightOwl')?.winner.login.toLowerCase() : undefined
    const weeks = addWrappedAwards(current.weeks, weekId, awards.filter(({ id }) =>
      !(id === 'babbelaar' && wordWinner) && !(id === 'comeback' && comebackWinner) && !(id === 'nightOwl' && overnightWinner)))
    const knownWinners = current.babbelaarWords[weekId] ?? []
    const babbelaarWords = wordWinner && !knownWinners.includes(wordWinner)
      ? { ...current.babbelaarWords, [weekId]: [...knownWinners, wordWinner] }
      : current.babbelaarWords
    const knownComebacks = current.comebackWinners[weekId] ?? {}
    const savedWindow = comebackWinner !== undefined && Object.hasOwn(knownComebacks, comebackWinner)
      ? knownComebacks[comebackWinner] : undefined
    const newComeback = comebackWinner !== undefined &&
      (!savedWindow || !eligibleForComeback(current.memberships, comebackWinner, weekId, savedWindow))
    const knownNightOwls = current.nightOwlOvernight[weekId] ?? []
    const newNightOwl = overnightWinner !== undefined && !knownNightOwls.includes(overnightWinner)
    const completedWeekAwards = completedOnly ? addWrappedAwards(current.completedWeekAwards, weekId,
      awards.filter(({ id }) => id !== 'comeback' && !(id === 'nightOwl' && overnightWinner))) : current.completedWeekAwards
    if (weeks === current.weeks && babbelaarWords === current.babbelaarWords && !newComeback && !newNightOwl &&
        completedWeekAwards === current.completedWeekAwards) return current.confirmed
    const raw = { ...current.raw, weeks }
    if (babbelaarWords !== current.babbelaarWords) {
      const existing = isObject(current.raw.babbelaarWords) ? current.raw.babbelaarWords : {}
      Object.assign(raw, { babbelaarWords: { ...existing, [weekId]: babbelaarWords[weekId] } })
    }
    if (newComeback) {
      const existing = isObject(current.raw.comebackWinners) ? current.raw.comebackWinners : {}
      const currentWeek = isObject(existing[weekId]) ? existing[weekId] : {}
      const window = { start: new Date(week.start).toISOString(), end: new Date(week.end).toISOString(), ...(completedOnly && { zone }) }
      Object.assign(raw, { comebackWinners: { ...existing, [weekId]: { ...currentWeek, [comebackWinner]: window } } })
    }
    if (newNightOwl) {
      const existing = isObject(current.raw.nightOwlOvernight) ? current.raw.nightOwlOvernight : {}
      Object.assign(raw, { nightOwlOvernight: { ...existing, [weekId]: [...knownNightOwls, overnightWinner] } })
    }
    if (completedWeekAwards !== current.completedWeekAwards) {
      const existing = isObject(current.raw.completedWeekAwards) ? current.raw.completedWeekAwards : {}
      const currentWeek = isObject(existing[weekId]) ? existing[weekId] : {}
      Object.assign(raw, { completedWeekAwards: { ...existing, [weekId]: { ...currentWeek, ...completedWeekAwards[weekId] } } })
    }
    writes.set(PATHS.wrappedAwards, raw)
    return decodeWrappedAwardFile(raw, this.wrappedWorkspaceId)?.confirmed
  }

  private async hasCompletedWrappedOpening(files: Map<string, string>, login: string, week: WrappedWeek, zone: string) {
    const path = PATHS.preferences(login)
    if (!files.has(path)) return false
    const raw = await this.store.read<{ completedWeekViews?: unknown }>(path, files)
    const at = decodeCompletedWeekViews(raw?.completedWeekViews)?.[wrappedWeekId(week)]
    return !!at && Date.parse(at) <= Date.now() && week.end <= publishedStudyWeek(Date.parse(at), zone).end
  }

  private async matchesTrophyRecoveryInputs(files: Map<string, string>, expected: readonly TimeEntry[], week: WrappedWeek) {
    // Validate the write snapshot independently of shared diagnostics. Deduplicate all
    // shards before selecting the week because a newer copy may live in a different month.
    const paths = [...files.keys()].filter(isEntryPath)
    const decoded = await Promise.all(paths.map(async (path) => entriesCodec.decode(await this.store.read<unknown>(path, files), path)))
    if (decoded.some(({ unreadable, issues }) => unreadable || issues > 0)) return false
    const weekSignature = (entries: readonly TimeEntry[]) =>
      wrappedEntrySignature(entries.filter(({ start }) => Date.parse(start) >= week.start), week.end)
    return weekSignature(dedupe(decoded.flatMap(({ value }) => value))) === weekSignature(expected)
  }

  async getWrappedTrophies(confirm = false, onVerified?: (snapshot: WrappedTrophySnapshot) => void, targetWeekId?: string): Promise<WrappedTrophySnapshot | null> {
    if (targetWeekId !== undefined && targetWeekId !== WRAPPED_RECOVERY_WEEK_ID && targetWeekId < FIRST_OVERNIGHT_NIGHT_OWL_WEEK_ID) return null
    const source = await this.currentWrappedAwardSnapshot(Date.now(), targetWeekId)
    if (!source) return null
    const { files, zone, week, weekId, awards, rosterRevision, historyRevision, membershipRevision } = source
    const inputsCurrent = () => rosterRevision === this.studyRosterRevision &&
      historyRevision === this.studyHistorySnapshot?.historyRevision &&
      source.preferenceRevision === this.studyHistorySnapshot?.preferenceRevision &&
      (source.checkedLedgerRevision === undefined || source.checkedLedgerRevision === this.studyHistorySnapshot?.wrappedAwardsRevision) &&
      source.timersCurrent() && !this.hasWrappedInputProblems(!usesCompletedWrappedSessions(weekId))
    const ownLogin = this.me?.login.toLowerCase()
    if (usesCompletedWrappedSessions(weekId)) {
      if (!inputsCurrent()) return null
      const missing = awards.filter(({ id, winner }) => {
        if (id === 'nineToFive') return !Object.values(source.confirmedWeek ?? {}).some(ids => ids.includes(id))
        const login = winner.login.toLowerCase()
        return id === 'nightOwl' && !(source.confirmedWeek && Object.hasOwn(source.confirmedWeek, login) &&
          source.confirmedWeek[login]?.includes(id))
      })
      const opened = async (snapshot: Map<string, string>) => {
        const eligible = []
        for (const award of missing) {
          if (await this.hasCompletedWrappedOpening(snapshot, award.winner.login.toLowerCase(), week, zone)) eligible.push(award)
        }
        return eligible
      }
      let confirmedAwards: WrappedAwardLedger | undefined
      let confirmationPending = false
      if (confirm && !this.readOnly && missing.length) {
        try {
          if ((await opened(files)).length) {
            await this.identity.verifyWorkspace?.(true)
            const writes = new Map<string, unknown>()
            await this.store.writeMany(writes, 'wrapped: confirm trophies from existing openings', async (snapshot) => {
              writes.clear()
              confirmedAwards = undefined
              const fresh = await snapshot()
              if (!await this.refreshWrappedRoster() ||
                  (fresh.get(PATHS.workspace) !== files.get(PATHS.workspace) && await this.wrappedWorkspaceZone(fresh) !== zone) ||
                  !await this.matchesTrophyRecoveryInputs(fresh, source.entries, week) ||
                  !inputsCurrent()) {
                confirmationPending = true
                return
              }
              const verified = await opened(fresh)
              if (verified.length) {
                confirmedAwards = await this.stageWrappedAwards(writes, fresh, week, zone, verified, { revision: rosterRevision })
                confirmationPending = !confirmedAwards
              }
            })
          }
        } catch (error) {
          if (isStorageError(error) && ['auth', 'forbidden', 'notFound', 'publicRepo'].includes(error.kind)) throw error
          confirmedAwards = undefined
          confirmationPending = true
        }
      }
      if (!inputsCurrent()) return null
      const confirmedWeek = confirmedAwards?.[weekId] ?? source.confirmedWeek ?? {}
      const viewed = new Set(Object.keys(confirmedWeek))
      const unlocked = [...viewed].filter((login) => this.canShowWrappedTrophies(login)).flatMap((login) =>
        WRAPPED_AWARDS.filter((id) => confirmedWeek[login]?.includes(id)).map((id) =>
          awards.find((award) => award.id === id && award.winner.login.toLowerCase() === login) ?? { id, winner: { login } }))
      return { weekId, historyRevision, rosterRevision, membershipRevision, viewed: [...viewed],
        awards: [...unlocked, ...awards.filter(({ winner }) => winner.login.toLowerCase() === ownLogin && !viewed.has(ownLogin))],
        confirmedAwards, confirmedFromRevision: files.get(PATHS.wrappedAwards) ?? '', confirmationPending }
    }
    const opened = await this.wrappedAwardViewers(awards, files, weekId)
    if (!inputsCurrent()) return null
    const publicAwards = awards.filter(({ winner }) => opened.has(winner.login.toLowerCase()))
    const makeWeekly = (viewed: ReadonlySet<string>): WrappedTrophySnapshot => ({
      weekId, historyRevision, rosterRevision, membershipRevision, viewed: [...viewed],
      awards: awards.filter(({ winner }) => {
        const login = winner.login.toLowerCase()
        return viewed.has(login) || (login === ownLogin && !opened.has(login))
      }),
    })
    const unverified: WrappedTrophySnapshot = { weekId, historyRevision, rosterRevision, awards: [], viewed: [] }
    let weekly = makeWeekly(opened)
    const invalidateWeekly = () => {
      weekly = unverified
      onVerified?.(weekly)
    }
    let confirmedAwards
    let confirmationPending = false
    if (confirm && !this.readOnly && publicAwards.length) {
      try {
        const current = await this.readWrappedAwardFile(files)
        if (current && addWrappedAwards(current.confirmed, weekId, publicAwards) !== current.confirmed) {
          weekly = unverified
          await this.identity.verifyWorkspace?.(true)
          if (!inputsCurrent()) return null
          const writes = new Map<string, unknown>()
          await this.store.writeMany(writes, 'wrapped: confirm published weekly trophies', async (snapshot) => {
            writes.clear()
            confirmedAwards = undefined
            const fresh = await snapshot()
            const checkingComeback = includesCorrectedComeback(weekId, publicAwards)
            const rosterAvailable = weekId < WRAPPED_RECOVERY_WEEK_ID || await this.refreshWrappedRoster()
            const matchingActivity = sameWrappedInputs(files, fresh) || (
              (sameWrappedInputs(files, fresh, false) ||
                wrappedEntrySignature(await this.entriesAt(fresh), week.end) === wrappedEntrySignature(source.entries, week.end)) &&
              wrappedTimerSignature(await this.timersAt(fresh, false), week.end) === source.timerSignature)
            if (!rosterAvailable || !inputsCurrent() || !matchingActivity ||
                (checkingComeback && fresh.get(PATHS.wrappedAwards) !== files.get(PATHS.wrappedAwards) &&
                  membershipRevision !== (await this.readWrappedAwardFile(fresh))?.membershipRevision) ||
                (fresh.get(PATHS.workspace) !== files.get(PATHS.workspace) && await this.wrappedWorkspaceZone(fresh) !== zone)) {
              confirmationPending = true
              weekly = unverified
              onVerified?.(weekly)
              return
            }
            const valid = await this.wrappedAwardViewers(publicAwards, fresh, weekId)
            confirmedAwards = await this.stageWrappedAwards(writes, fresh, week, zone,
              publicAwards.filter(({ winner }) => valid.has(winner.login.toLowerCase())),
              { revision: rosterRevision, membershipRevision })
            if (!inputsCurrent()) {
              writes.clear()
              confirmedAwards = undefined
              confirmationPending = true
              weekly = unverified
            } else {
              weekly = makeWeekly(valid)
            }
            onVerified?.(weekly)
          }, invalidateWeekly)
        }
      } catch (error) {
        if (isStorageError(error) && ['auth', 'forbidden', 'notFound', 'publicRepo'].includes(error.kind)) throw error
        weekly = unverified
        confirmedAwards = undefined
        confirmationPending = true
      }
    }
    if (!inputsCurrent()) return null
    return { ...weekly, confirmedAwards, confirmedFromRevision: files.get(PATHS.wrappedAwards) ?? '', confirmationPending }
  }

  async changeExam(change: ExamChange) {
    if (this.readOnly) throw new StorageError('readOnly')
    const schedule = this.store.examSchedule
    if (!schedule) throw new StorageError('forbidden')
    if (!change || Object.keys(change).length !== 2 ||
        (change.before === null && change.after === null) ||
        (change.before !== null && !validExam(change.before, true)) ||
        (change.after !== null && !validExam(change.after, false))) throw new StorageError('invalid')
    const { before, after } = change
    const exams = await schedule.list()
    if (before && !exams.some((e) => e.id === before.id && e.date === before.date && e.projectId === before.projectId)) {
      throw new StorageError('conflict')
    }
    if (after) {
      const { login } = await this.getCurrentUser()
      const current = workspaceCodec.decode(await this.store.read<unknown>(PATHS.workspace), PATHS.workspace)
      if (current.unreadable || Object.hasOwn(current.rest.other, 'study')) throw new StorageError('corruptData')
      if (!current.value.projects.some((p) => p.id === after.projectId && !p.archived) ||
          !isProjectAllowed(current.value, login, after.projectId)) throw new StorageError('projectNotAssigned')
      if (exams.some((e) => e.id !== before?.id && e.date === after.date && e.projectId === after.projectId)) {
        throw new StorageError('examDuplicate')
      }
    }
    const result = after && { ...after, id: before?.id ?? newId() }
    schedule.stage(before, result)
    return result
  }

  async setProjectFavorite(projectId: string, favorite: boolean): Promise<string[]> {
    if (this.readOnly) throw new StorageError('readOnly')
    const login = await this.preferenceOwner()
    const path = PATHS.preferences(login)
    const writes = new Map<string, unknown>()
    let result: string[] = []
    await this.store.writeMany(writes, 'preferences: update favorite projects', async (snapshot) => {
      writes.clear()
      const files = await snapshot()
      const current = workspaceCodec.decode(await this.store.read<unknown>(PATHS.workspace, files), PATHS.workspace)
      if (current.unreadable || Object.hasOwn(current.rest.other, 'study')) {
        throw new StorageError('corruptData', 'Project assignments cannot be read', { path: PATHS.workspace })
      }
      const workspace = current.value
      if (!workspace.projects.some((project) => project.id === projectId && !project.archived) ||
          !isProjectAllowed(workspace, login, projectId)) throw new StorageError('projectNotAssigned')
      const { value, rest } = await this.readProjectFavorites(path, files)
      const ids = new Set(value)
      const changed = ids.has(projectId) !== favorite
      if (favorite) ids.add(projectId)
      else ids.delete(projectId)
      result = [...ids]
      if (changed) writes.set(path, projectFavoritesCodec.encode(result, rest))
    })
    return result
  }

  async getFeatureSuggestions(fresh = false): Promise<FeatureSuggestionsSnapshot> {
    const files = await (fresh ? this.store.listFilesAtCurrentHead?.(true) ?? this.store.listFiles(true) : this.store.listFiles())
    const path = PATHS.featureSuggestions
    const board = await this.readFile(path, featureSuggestionsCodec, files)
    return { active: board?.active ?? [], revision: files.get(path) ?? '' }
  }

  async addFeatureSuggestion(name: string, description: string): Promise<FeatureSuggestion[]> {
    const author = await this.suggestionActor()
    const trimmedName = typeof name === 'string' ? name.trim() : ''
    const trimmedDescription = typeof description === 'string' ? description.trim() : ''
    if (!trimmedName || !trimmedDescription || trimmedName.length > suggestionNameMax ||
        trimmedDescription.length > suggestionDescriptionMax) throw new StorageError('invalid')
    const suggestion: FeatureSuggestion = {
      id: newId(),
      name: trimmedName,
      description: trimmedDescription,
      author,
      createdAt: new Date().toISOString(),
      votes: {},
    }
    return this.updateFeatureSuggestions('suggestions: add', (active) => {
      if (active.some((item) => item.author.toLowerCase() === author)) {
        throw new StorageError('suggestionLimit')
      }
      return [...active, suggestion]
    })
  }

  async setFeatureSuggestionVote(id: string, vote: SuggestionReaction | null): Promise<FeatureSuggestion[]> {
    const login = await this.suggestionActor()
    if (vote !== null && !isSuggestionReaction(vote)) throw new StorageError('invalid')
    return this.updateFeatureSuggestions('suggestions: vote', (active) => {
      if (!active.some((item) => item.id === id)) throw new StorageError('suggestionClosed')
      return active.map((item) => {
        if (item.id !== id) return item
        const votes = { ...item.votes }
        if (vote === null) delete votes[login]
        else votes[login] = vote
        return { ...item, votes }
      })
    })
  }

  async closeFeatureSuggestion(id: string, reason: 'complete' | 'delete'): Promise<FeatureSuggestion[]> {
    await this.suggestionActor()
    if (reason !== 'complete' && reason !== 'delete') throw new StorageError('invalid')
    const owner = await this.identity.isAdmin(true).catch((error: unknown) => {
      if (isStorageError(error, 'forbidden')) return false
      throw error
    })
    if (!owner) throw new StorageError('forbiddenRole')
    return this.updateFeatureSuggestions(`suggestions: ${reason}`, (active) => {
      if (!active.some((item) => item.id === id)) throw new StorageError('suggestionClosed')
      return active.filter((item) => item.id !== id)
    })
  }

  private async suggestionActor() {
    const { login } = await this.assertWritable()
    if (!isLogin(login)) throw new StorageError('invalid')
    return login.toLowerCase()
  }

  private async updateFeatureSuggestions(message: string, update: (active: FeatureSuggestion[]) => FeatureSuggestion[]) {
    const { active } = await this.writeFile(PATHS.featureSuggestions, featureSuggestionsCodec,
      (current) => ({ active: update(current?.active ?? []) }), message)
    return active
  }

  async listMembers(): Promise<Member[]> {
    const { members, verifiedRoster } = await this.team(true)
    this.rememberWrappedRoster(members, verifiedRoster)
    return members
  }

  private async refreshWrappedRoster() {
    try {
      const [me, collaborators] = await Promise.all([this.getCurrentUser(), this.identity.listCollaborators({ all: true, fresh: true })])
      this.rememberWrappedRoster([me, ...(collaborators ?? [])], collaborators !== null)
      return collaborators !== null
    } catch (error) {
      if (isStorageError(error) && ['auth', 'forbidden', 'notFound', 'publicRepo'].includes(error.kind)) throw error
      return false
    }
  }

  private rememberWrappedRoster(members: readonly Member[], verifiedRoster: boolean) {
    const eligible = new Set(members.flatMap(({ login }) =>
      (verifiedRoster || login === this.me?.login) && isLogin(login) ? [login.toLowerCase()] : []))
    if (verifiedRoster !== this.studyRosterVerified || eligible.size !== this.studyMemberLogins?.size ||
        [...eligible].some((login) => !this.studyMemberLogins?.has(login))) {
      this.studyRosterRevision++
      this.studyMemberLogins = eligible
    }
    this.studyRosterVerified = verifiedRoster
  }

  /**
   * Members with the known owners. Without the collaborator list, members come from the data
   * files and `roles.json`, and only the current user's owner status is known.
   */
  private async team(all = false): Promise<{
    members: Member[]
    owners: Set<string>
    roles: Record<string, Role>
    configured: boolean
    verifiedRoster: boolean
  }> {
    const [me, admin, collaborators, files] = await Promise.all([
      this.getCurrentUser(),
      this.identity.isAdmin(),
      this.identity.listCollaborators({ all }),
      this.store.listFiles(),
    ])
    const [rolesFile, displayNames] = await Promise.all([this.readFile(PATHS.roles, rolesCodec, files), this.displayNamesAt(files)])
    const roles = rolesFile?.roles ?? {}
    const members = new Map<string, Member>()
    const owners = new Set<string>()
    if (collaborators) {
      for (const { admin: isAdmin, ...m } of collaborators) {
        members.set(m.login, m)
        if (isAdmin) owners.add(m.login)
      }
    } else {
      const logins = [...files.keys()]
        .filter((p) => isEntryPath(p) || isTimerPath(p))
        .map((p) => ownerOfPath(p))
      for (const login of [...logins, ...Object.keys(roles)]) {
        if (login && !members.has(login)) members.set(login, { login, avatarUrl: null })
      }
    }
    members.set(me.login, me)
    if (admin) owners.add(me.login)
    else owners.delete(me.login)
    return {
      members: [...members.values()].sort((a, b) => a.login.localeCompare(b.login)).map((member) => {
        const displayName = displayNames.get(member.login.toLowerCase())
        return displayName ? { ...member, displayName } : member
      }),
      owners,
      roles,
      configured: rolesFile !== null,
      verifiedRoster: collaborators !== null,
    }
  }

  // ---- roles ---------------------------------------------------------------

  async getAccess(): Promise<Access> {
    const [me, admin, rolesFile] = await Promise.all([
      this.getCurrentUser(),
      this.identity.isAdmin(),
      this.readFile(PATHS.roles, rolesCodec),
    ])
    return accessFor(me.login, rolesFile?.roles ?? {}, new Set(admin ? [me.login] : []))
  }

  async listRoles(): Promise<TeamRoles> {
    const { members, owners, roles, configured } = await this.team()
    return {
      members: members.map((m) => ({ ...m, ...accessFor(m.login, roles, owners) })),
      configured,
    }
  }

  async setRole(login: string, role: Role): Promise<void> {
    const me = await this.assertCan('assignRoles')
    if (!isRole(role)) throw new StorageError('invalid', `Unknown role ${String(role)}`)
    if (!isLogin(login)) throw new StorageError('invalid', `Invalid login ${login}`)
    if ((await this.team()).owners.has(login)) {
      throw new StorageError('invalid', 'The role of an owner cannot be changed')
    }
    await this.writeFile(
      PATHS.roles,
      rolesCodec,
      (cur) => ({ roles: { ...cur?.roles, [login]: role } }),
      `role: set ${login} to ${role} (${me.login})`,
    )
  }

  // ---- entries -------------------------------------------------------------

  async listEntries(range: DateRange): Promise<TimeEntry[]> {
    const firstMonth = monthKey(range.from)
    const lastMonth = monthKey(range.to)
    const files = await this.store.listFiles()
    const paths = [...files.keys()].filter((p) => {
      const m = ENTRY_PATH.exec(p)
      return m !== null && isEntryPath(p) && m[2]! >= firstMonth && m[2]! <= lastMonth
    })
    const from = range.from.getTime()
    const to = range.to.getTime()
    return (await this.readEntryFiles(paths, files)).filter((e) => {
      const t = new Date(e.start).getTime()
      return t >= from && t <= to
    })
  }

  async listAllEntries(): Promise<TimeEntry[]> {
    return this.entriesAt(await this.store.listFiles())
  }

  invalidateEntrySnapshot(): void {
    this.store.invalidate()
  }

  async listStudyHistory(fresh = false): Promise<StudyHistorySnapshot> {
    const files = await this.store.listFiles(fresh)
    const entries = await this.entriesAt(files)
    const previous = this.studyHistorySnapshot
    const historyRevision = previous?.entries === entries ? previous.historyRevision : (previous?.historyRevision ?? 0) + 1
    const preferenceRevision = JSON.stringify([...files].filter(([path]) => /^preferences\/[a-z\d-]+\.json$/.test(path)).sort())
    const displayNameRevision = files.get(PATHS.displayNames) ?? ''
    const featureSuggestionsRevision = files.get(PATHS.featureSuggestions) ?? ''
    const wrappedAwardsRevision = files.get(PATHS.wrappedAwards) ?? ''
    const snapshot = { entries, historyRevision, preferenceRevision, displayNameRevision, featureSuggestionsRevision,
      wrappedAwardsRevision, timerRevision: timerRevision(files) }
    this.studyHistorySnapshot = { ...snapshot, files }
    return snapshot
  }

  private async entriesAt(files: Map<string, string>): Promise<TimeEntry[]> {
    const versions = new Map([...files].filter(([path]) => isEntryPath(path)))
    const cached = this.history
    if (cached && versions.size === cached.versions.size &&
        [...versions].every(([path, version]) => cached.versions.get(path) === version)) return cached.pending
    for (const path of cached?.versions.keys() ?? []) {
      if (!files.has(path)) {
        this.decoded.delete(path)
        this.problems.delete(path)
      }
    }
    const pending = this.readEntryFiles([...versions.keys()], files)
    const history = { versions, pending }
    this.history = history
    try {
      return await pending
    } catch (error) {
      if (this.history === history) this.history = undefined
      throw error
    }
  }

  private async readEntryFiles(paths: string[], files: Map<string, string>): Promise<TimeEntry[]> {
    const contents = await Promise.all(paths.map((p) => this.readFile(p, entriesCodec, files)))
    return dedupe(contents.flatMap((f) => f ?? []))
  }

  async saveEntry(entry: TimeEntry, previousStart?: string): Promise<TimeEntry> {
    const actor = await this.entryActor(entry.login)
    assertEntryTimes(entry)
    const isUpdate = previousStart !== undefined
    if (entry.projectId !== null) {
      const workspace = await this.getWorkspace()
      if (!isProjectAllowed(workspace, entry.login, entry.projectId)) {
        const existing = isUpdate ? await this.readFile(
          PATHS.entries(entry.login, monthKey(previousStart)), entriesCodec,
        ) : null
        if (!existing?.some((item) => item.id === entry.id && item.projectId === entry.projectId)) {
          throw new StorageError('projectNotAssigned')
        }
      }
    }
    const { addedBy, addedVia } = await this.entryMarks(entry, previousStart)
    const saved: TimeEntry = { ...entry, addedBy, addedVia, updatedAt: new Date().toISOString() }
    if (!addedBy) delete saved.addedBy
    if (!addedVia) delete saved.addedVia
    const path = PATHS.entries(saved.login, monthKey(saved.start))
    const verb = isUpdate ? 'update' : 'add'
    const message = `entry: ${verb} ${formatHM(durationMs(saved.start, saved.end))} ${quote(saved.description)}${actor}`
    const oldPath = isUpdate ? PATHS.entries(saved.login, monthKey(previousStart)) : path
    const withoutSaved = (entries: TimeEntry[]) => entries.filter((item) => item.id !== saved.id)
    if (oldPath === path) {
      await this.writeFile(path, entriesCodec, (current) => [...withoutSaved(current ?? []), saved], message)
    } else {
      const writes = new Map<string, unknown>()
      await this.store.writeMany(writes, message, async (snapshot) => {
        const files = await snapshot()
        for (const target of [oldPath, path]) {
          const raw = await this.store.read<unknown>(target, files)
          const decoded = entriesCodec.decode(raw ?? [], target)
          if (decoded.unreadable) throw new StorageError('corruptData', undefined, { path: target })
          const remaining = withoutSaved(decoded.value)
          if (target === path) remaining.push(saved)
          writes.set(target, entriesCodec.encode(remaining, decoded.rest))
        }
      })
    }
    return saved
  }

  async saveEntries(entries: TimeEntry[]): Promise<TimeEntry[]> {
    if (entries.length === 0) return []
    const me = await this.assertWritable()
    const workspace = await this.getWorkspace()
    // Check every entry before writing anything.
    for (const e of entries) {
      await this.entryActor(e.login)
      assertEntryTimes(e)
      if (!isProjectAllowed(workspace, e.login, e.projectId)) {
        throw new StorageError('projectNotAssigned')
      }
    }
    const now = new Date().toISOString()
    const addedVia = await this.newEntryClient()
    const saved = entries.map((e) => {
      const s: TimeEntry = {
        ...e,
        addedBy: e.login === me.login ? undefined : me.login,
        addedVia,
        updatedAt: now,
      }
      if (!s.addedBy) delete s.addedBy
      if (!s.addedVia) delete s.addedVia
      return s
    })
    const byPath = new Map<string, TimeEntry[]>()
    for (const e of saved) {
      const path = PATHS.entries(e.login, monthKey(e.start))
      byPath.set(path, [...(byPath.get(path) ?? []), e])
    }
    const first = saved[0]!
    const members = new Set(saved.map((e) => e.login)).size
    const message = `entry: add ${formatHM(durationMs(first.start, first.end))} ${quote(first.description)} for ${members} ${members === 1 ? 'member' : 'members'} (${me.login})`

    for (let attempt = 0; ; attempt++) {
      this.store.invalidate()
      const snapshot = await this.store.listFiles()
      const files = new Map<string, unknown>()
      for (const [path, added] of byPath) {
        const raw = await this.store.read<unknown>(path, snapshot)
        const d = entriesCodec.decode(raw ?? [], path)
        if (d.unreadable) throw new StorageError('corruptData', `${path} cannot be read`, { path })
        const ids = new Set(added.map((e) => e.id))
        files.set(
          path,
          entriesCodec.encode([...d.value.filter((e) => !ids.has(e.id)), ...added], d.rest),
        )
      }
      try {
        await this.store.writeMany(files, message, async () => {
          // The file contents above were computed once: recompute if one of them changed.
          this.store.invalidate()
          const current = await this.store.listFiles()
          if ([...byPath.keys()].some((p) => current.get(p) !== snapshot.get(p))) {
            throw new StorageError('conflict', 'Entries changed while saving')
          }
        })
        return saved
      } catch (e) {
        if (!isStorageError(e, 'conflict') || attempt >= 2) throw e
      }
    }
  }

  async deleteEntry(entry: TimeEntry): Promise<void> {
    const actor = await this.entryActor(entry.login)
    await this.writeFile(
      PATHS.entries(entry.login, monthKey(entry.start)),
      entriesCodec,
      (cur) => (cur ?? []).filter((e) => e.id !== entry.id),
      `entry: delete ${quote(entry.description)}${actor}`,
    )
  }

  /**
   * Who added the entry for its owner (the current user when creating another member's entry)
   * and through which AI assistant (while the team marks AI entries). On edits, whatever the
   * stored copy says: clients cannot set or change either.
   */
  private async entryMarks(
    entry: TimeEntry,
    previousStart?: string,
  ): Promise<{ addedBy?: string; addedVia?: string }> {
    if (previousStart === undefined) {
      const me = await this.getCurrentUser()
      return {
        addedBy: entry.login === me.login ? undefined : me.login,
        addedVia: await this.newEntryClient(),
      }
    }
    const stored = (
      await this.readFile(PATHS.entries(entry.login, monthKey(previousStart)), entriesCodec)
    )?.find((e) => e.id === entry.id)
    return { addedBy: stored?.addedBy, addedVia: stored?.addedVia }
  }

  /** The client name new entries record, or undefined when there is none or marking is off. */
  private async newEntryClient(): Promise<string | undefined> {
    if (!this.client) return undefined
    return (await this.getWorkspace()).markAiEntries ? this.client : undefined
  }

  /**
   * Checks that the current user may change entries of `owner` and returns the commit message
   * suffix: " (alice)" for own entries, " for bob (alice)" for another member's.
   */
  private async entryActor(owner: string): Promise<string> {
    const me = await this.assertWritable()
    if (owner === me.login) return ` (${me.login})`
    await this.assertCan('editOthersEntries')
    return ` for ${owner} (${me.login})`
  }

  // ---- timers --------------------------------------------------------------

  /** Read-only admission check. The alarm repeats authorization at write time. */
  async observeTimerStop(target: TimerTarget) {
    const { login } = await this.timerActor(target)
    const files = await (this.store.listTimerFiles?.() ?? this.store.listFiles())
    const timer = await this.readFile(PATHS.timer(login), timerCodec, files)
    return timer?.id === target.timerId && timer.login === login
      ? this.store.getObservedTimerVersion?.(files) : undefined
  }

  async getTimer(): Promise<RunningTimer | null> {
    const me = await this.getCurrentUser()
    const files = await (this.store.listTimerFiles?.() ?? this.store.listFiles())
    const timer = await this.readFile(PATHS.timer(me.login), timerCodec, files)
    if (timer) this.recordTimerVersions(files, [timer])
    return timer
  }

  async listTimers(): Promise<RunningTimer[]> {
    return this.timersAt(await (this.store.listTimerFiles?.() ?? this.store.listFiles()))
  }

  getObservedTimerVersion(target: TimerTarget) {
    return this.observedTimerVersions.get(`${target.login}:${target.timerId}`)
  }

  private recordTimerVersions(files: Map<string, string>, timers: RunningTimer[]) {
    const version = this.store.getObservedTimerVersion?.(files)
    if (!version) return
    for (const { login, id } of timers) this.observedTimerVersions.set(`${login}:${id}`, version)
  }

  async listStudyTimers() {
    const files = await (this.store.listTimerFiles?.() ?? this.store.listFiles())
    const snapshot = { timers: await this.timersAt(files), timerRevision: timerRevision(files) }
    this.studyTimerSnapshot = { ...snapshot, files }
    return snapshot
  }

  async listWrappedHistoryTimers(revision: string) {
    const history = this.studyHistorySnapshot
    if (!history || history.timerRevision !== revision) return null
    return this.timersAt(history.files, false)
  }

  private async timersAt(files: Map<string, string>, live = true) {
    for (const path of live ? this.problems.keys() : []) {
      if (isTimerPath(path) && !files.has(path)) {
        this.problems.delete(path)
        this.decoded.delete(path)
      }
    }
    const paths = [...files.keys()].filter(isTimerPath)
    const observed = this.studyTimerSnapshot
    const observedTimers = live ? undefined : new Map(observed?.timers.map((timer) => [PATHS.timer(timer.login), timer]))
    const timers = await Promise.all(paths.map(async (path) => {
      if (live) return this.readFile(path, timerCodec, files)
      const timer = observedTimers?.get(path)
      if (timer && observed?.files.get(path) === files.get(path)) return timer
      const decoded = timerCodec.decode(await this.store.read<unknown>(path, files), path)
      if (decoded.unreadable || decoded.issues) throw new StorageError('corruptData', 'Wrapped timer cannot be verified', { path })
      return decoded.value
    }))
    const present = timers.filter((timer): timer is RunningTimer => timer !== null)
    if (live) this.recordTimerVersions(files, present)
    return present
  }

  async startTimer(
    fields: TimerFields,
    now: Date = new Date(),
  ): Promise<{ timer: RunningTimer; stopped: TimeEntry | null }> {
    const me = await this.assertWritable()
    assertTimerTime(now)
    if (fields.projectId !== null && !isProjectAllowed(await this.getWorkspace(), me.login, fields.projectId)) {
      throw new StorageError('projectNotAssigned')
    }
    const current = await this.getTimer()
    const previous = current && { login: me.login, timerId: current.id }
    const stopped = previous ? await this.stopTimer(now, previous, undefined, {
      observedVersion: this.getObservedTimerVersion(previous),
    }) : null
    const timer: RunningTimer = {
      id: newId(),
      login: me.login,
      start: now.toISOString(),
      description: fields.description,
      projectId: fields.projectId,
      tagIds: fields.tagIds,
      ...(fields.issueRef ? { issueRef: fields.issueRef } : {}),
    }
    await this.writeFile(
      PATHS.timer(me.login),
      timerCodec,
      (current) => {
        if (current) throw new StorageError('conflict')
        return timer
      },
      `timer: start ${quote(timer.description)} (${me.login})`,
      false,
      (version) => this.observedTimerVersions.set(`${timer.login}:${timer.id}`, version),
    )
    return { timer, stopped }
  }

  async updateTimer(patch: TimerPatch, expectedId?: string): Promise<RunningTimer | null> {
    const me = await this.assertWritable()
    if (patch.start !== undefined) {
      if (!isIsoTimestamp(patch.start)) throw new StorageError('invalid', 'Invalid timer start')
      assertTimerTime(new Date(patch.start))
    }
    const projectAllowed = patch.projectId == null ||
      isProjectAllowed(await this.getWorkspace(), me.login, patch.projectId)
    return this.writeFile(
      PATHS.timer(me.login),
      timerCodec,
      (cur) => {
        if (!cur) return null
        if (expectedId !== undefined && cur.id !== expectedId) throw new StorageError('conflict')
        if (!projectAllowed && cur.projectId !== patch.projectId) throw new StorageError('projectNotAssigned')
        return { ...cur, ...patch }
      },
      `timer: update (${me.login})`,
    )
  }

  async stopTimer(
    end: Date = new Date(),
    target?: TimerTarget,
    description?: string,
    { edits, originalStart, ownerLookupStart, observedVersion }: TimerStopOptions = {},
  ): Promise<TimeEntry | null> {
    const { login, by } = await this.timerActor(target)
    assertTimerTime(end)
    if (by && (description !== undefined || edits || originalStart !== undefined)) throw new StorageError('forbidden')
    if (edits) {
      if (!isIsoTimestamp(edits.start)) throw new StorageError('invalid', 'Invalid timer start')
      assertTimerTime(new Date(edits.start))
    }
    const timerPath = PATHS.timer(login)
    const endAt = (start: string) => {
      const startMs = Date.parse(start)
      return new Date(end.getTime() > startMs ? end.getTime() : startMs + 1000).toISOString()
    }
    let expectedId = target?.timerId
    const writes = new Map<string, unknown>()
    let saved: TimeEntry | null = null
    await this.store.writeMany(writes, `timer: stop (${login}${by ? `, by ${by}` : ''})`, async (snapshot) => {
      writes.clear()
      saved = null
      const files = await snapshot()
      const meta = await this.readFile(PATHS.meta, metaCodec, files)
      if (meta && meta.schemaVersion > SCHEMA_VERSION) throw new StorageError('schemaTooNew')
      if (by) {
        const roles = await this.readFile(PATHS.roles, rolesCodec, files)
        const access = accessFor(by, roles?.roles ?? {}, new Set(await this.identity.isAdmin() ? [by] : []))
        if (!can(access, 'stopOthersTimer')) throw new StorageError('forbiddenRole')
      }
      const timer = await this.readFile(timerPath, timerCodec, files)
      if (timer && timer.login !== login) throw new StorageError('corruptData')
      if (!timer || (expectedId !== undefined && timer.id !== expectedId)) {
        const start = by ? ownerLookupStart : edits?.start ?? originalStart
        if (expectedId && start && isIsoTimestamp(start)) {
          const entries = await this.readFile(PATHS.entries(login, monthKey(start)), entriesCodec, files)
          saved = entries?.find((entry) => entry.id === expectedId && (!by || entry.stoppedBy === by) &&
            entry.end === endAt(entry.start) && (description === undefined || entry.description === description) &&
            (!edits || (entry.start === edits.start && entry.projectId === edits.projectId))) ?? null
        }
        return
      }
      expectedId ??= timer.id
      if (edits?.projectId != null && edits.projectId !== timer.projectId) {
        const workspace = await this.readFile(PATHS.workspace, workspaceCodec, files)
        if (!isProjectAllowed(workspace ?? EMPTY_WORKSPACE, login, edits.projectId)) {
          throw new StorageError('projectNotAssigned')
        }
      }
      const start = edits?.start ?? timer.start
      const path = PATHS.entries(login, monthKey(start))
      const raw = await this.store.read<unknown>(path, files)
      const decoded = entriesCodec.decode(raw ?? [], path)
      if (decoded.unreadable) throw new StorageError('corruptData', undefined, { path })
      const existing = decoded.value.find((entry) => entry.id === timer.id)
      if (existing) {
        saved = existing
      } else {
        const now = new Date().toISOString()
        const entry: TimeEntry = {
          ...timer,
          start,
          projectId: edits ? edits.projectId : timer.projectId,
          description: description ?? timer.description,
          end: endAt(start),
          createdAt: now,
          updatedAt: now,
          ...(by ? { stoppedBy: by } : {}),
        }
        writes.set(path, entriesCodec.encode([...decoded.value, entry], decoded.rest))
        saved = entry
      }
      writes.set(timerPath, null)
    }, undefined, observedVersion ?? true)
    return saved
  }

  async discardTimer(target?: TimerTarget): Promise<boolean> {
    const { login, by } = await this.timerActor(target)
    let cleared = false
    await this.writeFile(
      PATHS.timer(login),
      timerCodec,
      (cur) => {
        cleared = cur !== null && (!target || cur.id === target.timerId)
        return cleared ? null : cur
      },
      `timer: discard${by ? ` (${login}, by ${by})` : ` (${login})`}`,
    )
    return cleared
  }

  /**
   * Whose timer a stop or discard acts on. Another member's timer needs `stopOthersTimer`;
   * `by` is then the acting member.
   */
  private async timerActor(target?: TimerTarget): Promise<{ login: string; by: string | null }> {
    const me = await this.assertWritable()
    if (!target || target.login === me.login) return { login: me.login, by: null }
    await this.assertCan('stopOthersTimer')
    return { login: target.login, by: me.login }
  }

  // ---- workspace -----------------------------------------------------------

  async getWorkspace(): Promise<Workspace> {
    return (await this.readFile(PATHS.workspace, workspaceCodec)) ?? EMPTY_WORKSPACE
  }

  async updateWorkspace(fn: (ws: Workspace) => Workspace, summary: string, strict = false): Promise<Workspace> {
    const me = await this.assertCan('manageWorkspace')
    return this.writeFile(
      PATHS.workspace,
      workspaceCodec,
      // Projects and tags only: team leaders change the team settings with their own methods.
      (cur) => ({ ...withoutTeamSettings(fn(cur ?? EMPTY_WORKSPACE)), ...teamSettings(cur) }),
      `workspace: ${summary} (${me.login})`,
      strict,
    )
  }
  async previewProjectDeletion(ids: readonly string[]): Promise<ProjectDeletionPreview> {
    const request: NonNullable<typeof this.deletion> = {}
    this.deletion = request
    await this.assertCan('deleteProjects')
    this.store.invalidate()
    const plan = await planProjectDeletion(this.store, ids)
    if (this.deletion === request && plan.preview.isolated) request.plan = plan
    return structuredClone(plan.preview)
  }
  async deleteProjects(previewId: string): Promise<string[]> {
    await this.assertCan('deleteProjects')
    if (!this.store.commitIsolatedProjectDeletion) throw new StorageError('forbidden')
    const plan = this.deletion?.plan
    if (!plan || plan.preview.id !== previewId) throw new StorageError('conflict')
    this.deletion = undefined
    if (plan.preview.timers.length) throw new StorageError('invalid')
    const projectIds = plan.preview.projects.map(({ id }) => id)
    await this.store.commitIsolatedProjectDeletion(plan.writes, plan.snapshot, projectIds)
    this.decoded.clear()
    this.history = undefined
    return projectIds
  }

  async setTeamTimeZone(zone: string | null): Promise<void> {
    const me = await this.assertCan('setTeamTimeZone')
    if (zone !== null && !isValidZone(zone)) {
      throw new StorageError('invalid', `Unknown time zone ${zone}`)
    }
    // Edits the raw file so clearing also removes an invalid value; everything else stays.
    await this.store.write<unknown>(
      PATHS.workspace,
      (raw) => {
        const cur = raw ?? { projects: [], tags: [] }
        if (workspaceCodec.decode(cur, PATHS.workspace).unreadable) {
          throw new StorageError('corruptData', `${PATHS.workspace} cannot be read`, {
            path: PATHS.workspace,
          })
        }
        const rest = { ...(cur as Record<string, unknown>) }
        delete rest.timeZone
        return zone ? { ...rest, timeZone: zone } : rest
      },
      `settings: team time zone ${zone ?? 'cleared'} (${me.login})`,
    )
  }

  async setMarkAiEntries(on: boolean): Promise<void> {
    const me = await this.assertCan('setAiMarking')
    await this.writeFile(
      PATHS.workspace,
      workspaceCodec,
      (cur) => {
        const ws = { ...(cur ?? EMPTY_WORKSPACE) }
        delete ws.markAiEntries
        return on ? { ...ws, markAiEntries: true } : ws
      },
      `settings: mark AI entries ${on ? 'on' : 'off'} (${me.login})`,
    )
  }

  // ---- backup --------------------------------------------------------------

  async exportBackup(): Promise<BackupFile> {
    const [workspace, members, entries] = await Promise.all([
      this.getWorkspace(),
      this.listMembers(),
      this.listAllEntries(),
    ])
    return {
      format: 'workaddict-backup',
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      workspace,
      members,
      entries: entries.sort((a, b) => a.start.localeCompare(b.start)),
    }
  }

  // ---- import --------------------------------------------------------------

  async isEmpty(): Promise<boolean> {
    // Counts real entries: deleting all entries leaves empty month files ("[]") behind.
    const files = await this.store.listFiles()
    const ws = await this.readFile(PATHS.workspace, workspaceCodec, files)
    if (ws && (ws.projects.length > 0 || ws.tags.length > 0)) return false
    const paths = [...files.keys()].filter(isEntryPath)
    return (await this.readEntryFiles(paths, files)).length === 0
  }

  async importData(
    data: ImportData,
    summary: string,
    opts?: { overwrite?: boolean },
  ): Promise<void> {
    const me = await this.assertCan('import')
    if (data.entries.some((e) => durationMs(e.start, e.end) <= 0)) {
      throw new StorageError('invalid', 'Entries must end after they start')
    }
    // An import replaces projects and tags but keeps the team settings.
    const workspace: Workspace = {
      ...withoutTeamSettings(data.workspace),
      ...teamSettings(await this.getWorkspace()),
    }
    const files = new Map<string, unknown>([[PATHS.workspace, workspace]])
    const sorted = [...data.entries].sort((a, b) => a.start.localeCompare(b.start))
    for (const e of sorted) {
      const path = PATHS.entries(e.login, monthKey(e.start))
      const list = (files.get(path) as TimeEntry[] | undefined) ?? []
      list.push(e)
      files.set(path, list)
    }
    const verb = opts?.overwrite ? 'import (replace existing data)' : 'import'
    await this.store.writeMany(files, `${verb}: ${summary} (${me.login})`, async () => {
      // Re-checked on every attempt: someone may have written data meanwhile.
      this.store.invalidate()
      if (!opts?.overwrite) {
        if (!(await this.isEmpty())) throw new StorageError('notEmpty')
        return []
      }
      return [...(await this.store.listFiles()).keys()].filter((p) => ENTRY_PATH.test(p))
    })
  }

  async reassignEntries(from: string, to: string, opts?: ReassignOptions): Promise<number> {
    const me = await this.assertCan('reassignEntries')
    if (!isLogin(from) || !isLogin(to) || from === to) {
      throw new StorageError('invalid', 'Choose two different members')
    }
    const former = from.startsWith('clockify.')
    if (former && (to.startsWith('clockify.') || (
      to !== me.login && !(await this.identity.listCollaborators())?.some(({ login }) => login === to)
    ))) {
      throw new StorageError('reassignTarget')
    }
    const cutoffTime = opts?.before?.getTime()
    if (cutoffTime !== undefined && !Number.isFinite(cutoffTime)) throw new StorageError('invalid')
    const moves = (entry: TimeEntry) =>
      entry.login === from && (cutoffTime === undefined || Date.parse(entry.start) < cutoffTime)

    this.store.invalidate()
    const snapshot = await this.store.listFiles()
    const paths = [...snapshot.keys()].filter(isEntryPath)
    const loaded = new Map(
      await Promise.all(paths.map(async (path) => {
        const decoded = entriesCodec.decode(await this.store.read<unknown>(path, snapshot), path)
        if (decoded.unreadable) throw new StorageError('corruptData', `${path} cannot be read`, { path })
        return [path, decoded] as const
      })),
    )
    const all = [...loaded.values()].flatMap(({ value }) => value)
    const moving = all.filter(moves)
    const count = moving.length
    const ids = new Set(moving.map(({ id }) => id))
    if (ids.size !== count || all.some((entry) => ids.has(entry.id) && !moves(entry))) {
      throw new StorageError('reassignCollision')
    }
    for (const { rest } of loaded.values()) {
      const collides = rest.some((record) =>
        record !== null && typeof record === 'object' && 'id' in record &&
          typeof record.id === 'string' && ids.has(record.id),
      )
      if (collides) {
        throw new StorageError('reassignCollision')
      }
    }
    if (opts?.expected) {
      const { expected } = opts
      const revisions = new Map(expected.entries.map(({ id, updatedAt }) => [id, updatedAt]))
      const visible = dedupe(all)
      if (
        count !== expected.entries.length || revisions.size !== count ||
        moving.some(({ id, updatedAt }) => revisions.get(id) !== updatedAt) ||
        visible.length !== expected.total ||
        visible.filter(({ login }) => login === from).length !== expected.source ||
        visible.filter(({ login }) => login === to).length !== expected.target
      ) {
        throw new StorageError('reassignChanged')
      }
    }
    if (!count) return 0

    const files = new Map<string, unknown>()
    const deletes: string[] = []
    const now = new Date().toISOString()
    for (const [path, source] of loaded) {
      if (ownerOfPath(path) !== from) continue
      const selected = source.value.filter(moves)
      if (!selected.length) continue
      const staying = source.value.filter((entry) => !moves(entry))
      if (staying.length > 0 || source.rest.length > 0) {
        files.set(path, entriesCodec.encode(staying, source.rest))
      } else deletes.push(path)

      const target = PATHS.entries(to, ENTRY_PATH.exec(path)![2]!)
      const existing = loaded.get(target)
      files.set(
        target,
        entriesCodec.encode(
          [
            ...(existing?.value ?? []),
            ...selected.map((entry) => ({ ...entry, login: to, updatedAt: now })),
          ],
          existing?.rest ?? [],
        ),
      )
    }

    const cutoff = opts?.before ? ` before ${dateKey(opts.before)}` : ''
    await this.store.writeMany(
      files,
      `reassign: ${count} ${count === 1 ? 'entry' : 'entries'} from ${from} to ${to}${cutoff} (${me.login})`,
      async (head) => {
        const current = await head()
        const currentPaths = [...current.keys()].filter(isEntryPath)
        if (
          currentPaths.length !== paths.length ||
          currentPaths.some((path) => current.get(path) !== snapshot.get(path))
        ) {
          throw new StorageError('conflict', 'Entries changed during the reassignment')
        }
        return deletes
      },
    )
    return count
  }

  async shiftEntries(login: string, range: DateRange, deltaMs: number): Promise<number> {
    const me = await this.assertCan('shiftEntries')
    if (!isLogin(login)) throw new StorageError('invalid', `Invalid login ${login}`)
    if (!Number.isInteger(deltaMs) || deltaMs === 0 || Math.abs(deltaMs) > MAX_ENTRY_MS) {
      throw new StorageError('invalid', 'The shift must be between 1 minute and 24 hours')
    }
    const from = range.from.getTime()
    const to = range.to.getTime()
    const moves = (e: TimeEntry) => {
      const t = new Date(e.start).getTime()
      return t >= from && t <= to
    }

    this.store.invalidate()
    const snapshot = await this.store.listFiles()
    const months = new Set(monthKeysInRange(range.from, range.to))
    const sources = [...snapshot.keys()].filter((p) => {
      const m = ENTRY_PATH.exec(p)
      return m?.[1] === login && months.has(m[2]!)
    })
    // Every file the shift reads or writes: valid entries plus invalid records kept untouched.
    const loaded = new Map<string, { value: TimeEntry[]; rest: unknown[] }>()
    const load = async (path: string) => {
      let f = loaded.get(path)
      if (!f) {
        const raw = await this.store.read<unknown>(path, snapshot)
        const d = entriesCodec.decode(raw ?? [], path)
        if (d.unreadable) throw new StorageError('corruptData', `${path} cannot be read`, { path })
        f = { value: d.value, rest: d.rest }
        loaded.set(path, f)
      }
      return f
    }
    const now = new Date().toISOString()
    const shifted: TimeEntry[] = []
    for (const path of sources) {
      const f = await load(path)
      for (const e of f.value.filter(moves)) {
        shifted.push({
          ...e,
          start: new Date(new Date(e.start).getTime() + deltaMs).toISOString(),
          end: new Date(new Date(e.end).getTime() + deltaMs).toISOString(),
          updatedAt: now,
        })
      }
      f.value = f.value.filter((e) => !moves(e))
    }
    if (shifted.length === 0) return 0
    for (const e of shifted) (await load(PATHS.entries(login, monthKey(e.start)))).value.push(e)

    const files = new Map<string, unknown>()
    const deletes: string[] = []
    for (const [path, f] of loaded) {
      if (f.value.length > 0 || f.rest.length > 0) {
        files.set(path, entriesCodec.encode(f.value, f.rest))
      } else if (snapshot.has(path)) deletes.push(path)
    }
    const count = shifted.length
    const offset = `${deltaMs < 0 ? '-' : '+'}${formatHM(Math.abs(deltaMs))}`
    await this.store.writeMany(
      files,
      `shift: ${count} ${count === 1 ? 'entry' : 'entries'} of ${login} by ${offset} from ${dateKey(range.from)} to ${dateKey(range.to)} (${me.login})`,
      async () => {
        // The file contents above were computed once; abort instead of overwriting newer data.
        this.store.invalidate()
        const current = await this.store.listFiles()
        if ([...loaded.keys()].some((p) => current.get(p) !== snapshot.get(p))) {
          throw new StorageError('conflict', 'Entries changed during the shift')
        }
        return deletes
      },
    )
    return count
  }

  /** Own timers and entries need no role. */
  private async assertWritable(): Promise<Member> {
    if (this.readOnly) throw new StorageError('readOnly')
    return this.getCurrentUser()
  }

  private async assertCan(action: Action): Promise<Member> {
    const me = await this.assertWritable()
    if (!can(await this.getAccess(), action)) {
      throw new StorageError('forbiddenRole', `Your role does not allow: ${action}`)
    }
    return me
  }
}
