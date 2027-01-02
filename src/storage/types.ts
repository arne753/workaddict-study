import type {
  Access,
  BackupFile,
  DateRange,
  Member,
  Project,
  Role,
  RunningTimer,
  TimeEntry,
  Workspace,
} from '../domain/types'
import type { Exam, ExamSchedule } from '../domain/exams'
import type { WrappedOpeningProof, WrappedViews } from '../domain/wrappedWeek'
import type { WrappedAwardLedger } from '../domain/lifetimeTrophies'
import type { WrappedTrophyAward } from '../domain/weeklyWrapped'
import type { MembershipHistory } from '../domain/comeback'
import type { FeatureSuggestion, SuggestionReaction } from '../domain/featureSuggestions'

export type TimerFields = Pick<RunningTimer, 'description' | 'projectId' | 'tagIds' | 'issueRef'>
export type TimerPatch = Partial<TimerFields & Pick<RunningTimer, 'start'>>
export type TimerStopEdits = Pick<RunningTimer, 'start' | 'projectId'>
export interface TimerStopOptions {
  /** Stable browser journal identifier for an atomic Cloudflare stop. */
  operation?: string
  /** Applies a corrected start and project in the same commit that saves the entry. */
  edits?: TimerStopEdits
  /** Allows a retry to identify an already saved entry after a lost response. */
  originalStart?: string
  /** Owner retry lookup only. Never used to change a timer. */
  ownerLookupStart?: string
  /** Opaque repository version that the timer view had already observed at the click. */
  observedVersion?: string
}
export interface WrappedTrophySnapshot {
  weekId: string
  historyRevision: number
  rosterRevision: number
  membershipRevision?: string
  awards: readonly WrappedTrophyAward[]
  viewed: readonly string[]
  confirmedAwards?: WrappedAwardLedger
  confirmedFromRevision?: string
  confirmationPending?: boolean
}
export interface ProjectDeletionPreview {
  id: string
  projects: Pick<Project, 'id' | 'name'>[]
  entryCount: number
  sessionCount: number
  memberCount: number
  durationMs: number
  dateRange?: { first: string; last: string }
  timers: Pick<RunningTimer, 'login' | 'projectId' | 'start'>[]
  isolated: boolean
}

export interface ReassignOptions {
  before?: Date
  expected?: {
    entries: readonly Pick<TimeEntry, 'id' | 'updatedAt'>[]
    source: number
    target: number
    total: number
  }
}
/** Another member's timer, identified by the id the caller saw so a newer timer stays untouched. */
export interface TimerTarget {
  login: string
  timerId: string
}

export interface StudyHistorySnapshot {
  entries: TimeEntry[]
  timerRevision: string
  historyRevision?: number
  preferenceRevision?: string
  wrappedAwardsRevision?: string
  displayNameRevision?: string
  featureSuggestionsRevision?: string
}

export interface StudyTimerSnapshot {
  timers: RunningTimer[]
  timerRevision: string
}

export interface FeatureSuggestionsSnapshot {
  active: FeatureSuggestion[]
  revision: string
}

export interface PersonalPreferences {
  favoriteProjectIds: string[]
  wrappedViews: WrappedViews | null
  completedWeekViews?: WrappedViews | null
}

export interface WrappedAnalyticsSnapshot {
  zone: string
  members: { member: Member; views: WrappedViews | null }[]
}

/**
 * The only way the app reads or writes data. UI code must not talk to GitHub directly,
 * so a different backend can replace the implementation.
 */
export interface StorageAdapter {
  readonly exams?: ExamSchedule
  readonly wrappedWorkspaceId?: string
  /** True when the data was written by a newer app version; all writes then fail. */
  readonly readOnly: boolean
  /** Prepares the data store (creates initial files, checks the schema version). */
  init(): Promise<void>

  getCurrentUser(): Promise<Member>
  listMembers(): Promise<Member[]>
  getFeatureSuggestions(fresh?: boolean): Promise<FeatureSuggestionsSnapshot>
  addFeatureSuggestion(name: string, description: string): Promise<FeatureSuggestion[]>
  setFeatureSuggestionVote(id: string, vote: SuggestionReaction | null): Promise<FeatureSuggestion[]>
  closeFeatureSuggestion(id: string, reason: 'complete' | 'delete'): Promise<FeatureSuggestion[]>

  /** The current user's effective role and owner status (owners = repository admins). */
  getAccess(): Promise<Access>
  /** All members with their effective roles; `configured` is false while `roles.json` is absent. */
  listRoles(): Promise<TeamRoles>
  /** Assigns a role to a non-owner member. Owners only. */
  setRole(login: string, role: Role): Promise<void>

  /** Entries of all members whose start lies within the range (inclusive). */
  listEntries(range: DateRange): Promise<TimeEntry[]>
  listAllEntries(): Promise<TimeEntry[]>
  invalidateEntrySnapshot(): void
  listStudyHistory(fresh?: boolean): Promise<StudyHistorySnapshot>
  listStudyTimers(): Promise<StudyTimerSnapshot>
  /**
   * Creates or updates an entry. Other members' entries need the editor role; the entry keeps
   * its login. Pass the previously stored start when editing.
   */
  saveEntry(entry: TimeEntry, previousStart?: string): Promise<TimeEntry>
  /**
   * Creates several new entries in one commit, e.g. the same time for several members: either
   * all are saved or none. Every entry is checked like `saveEntry` before anything is written.
   */
  saveEntries(entries: TimeEntry[]): Promise<TimeEntry[]>
  deleteEntry(entry: TimeEntry): Promise<void>

  getTimer(): Promise<RunningTimer | null>
  listTimers(): Promise<RunningTimer[]>
  getObservedTimerVersion?(target: TimerTarget): string | undefined
  /** Starts a timer; a running timer is stopped first and returned as `stopped`. */
  startTimer(
    fields: TimerFields,
    now?: Date,
    observedTimerId?: string,
  ): Promise<{ timer: RunningTimer; stopped: TimeEntry | null }>
  updateTimer(patch: TimerPatch, expectedId?: string): Promise<RunningTimer | null>
  /**
   * Stops the running timer. Returns null if no timer is running (e.g. stopped elsewhere).
   * With `target`, stops that member's timer (editors and team leaders for other members) and
   * returns null when it is gone or was replaced by a timer with another id.
   */
  stopTimer(end?: Date, target?: TimerTarget, description?: string, options?: TimerStopOptions): Promise<TimeEntry | null>
  /** Discards the running timer; `target` as for `stopTimer`. Returns whether a timer was cleared. */
  discardTimer(target?: TimerTarget): Promise<boolean>

  getWorkspace(): Promise<Workspace>
  getProjectFavorites(): Promise<string[]>
  setProjectFavorite(projectId: string, favorite: boolean): Promise<string[]>
  getPersonalPreferences(refresh?: boolean): Promise<PersonalPreferences>
  setDisplayName(name: string | null, target?: string): Promise<string | null>
  recordWrappedViews(views: WrappedViews, proof?: WrappedOpeningProof): Promise<WrappedViews>
  listWrappedHistoryTimers(timerRevision: string): Promise<RunningTimer[] | null>
  getWrappedTrophyRosterRevision(): number
  getWrappedTrophyMembers(): ReadonlySet<string> | undefined
  canShowWrappedTrophies(login: string): boolean
  getWrappedTrophies(confirm?: boolean, onVerified?: (snapshot: WrappedTrophySnapshot) => void, weekId?: string): Promise<WrappedTrophySnapshot | null>
  getLifetimeWrappedAwards(): Promise<WrappedAwardLedger>
  getWrappedAwardHistory(): Promise<{ awards: WrappedAwardLedger; memberships?: MembershipHistory; membershipRevision?: string }>
  getWrappedAnalytics(): Promise<WrappedAnalyticsSnapshot>
  /**
   * Applies a pure update function to projects and tags; it may be re-run on write conflicts.
   * The team settings (time zone, AI entry marking) are kept as stored.
   */
  updateWorkspace(fn: (ws: Workspace) => Workspace, summary: string, strict?: boolean): Promise<Workspace>
  previewProjectDeletion(ids: readonly string[]): Promise<ProjectDeletionPreview>
  deleteProjects(previewId: string): Promise<string[]>
  /** Sets or (with null) clears the team time zone in `workspace.json`. Team leaders only. */
  setTeamTimeZone(zone: string | null): Promise<void>
  /** Turns recording of `TimeEntry.addedVia` for AI assistants on or off. Team leaders only. */
  setMarkAiEntries(on: boolean): Promise<void>

  exportBackup(): Promise<BackupFile>

  /** True while the repository has no entries, projects, or tags. */
  isEmpty(): Promise<boolean>
  /**
   * Bulk import in one commit. The only operation that may write entries of other logins.
   * Refuses with `notEmpty` if data exists, unless `overwrite` is set: then all existing
   * entries, projects, and tags are replaced (running timers are kept).
   */
  importData(data: ImportData, summary: string, opts?: { overwrite?: boolean }): Promise<void>
  /**
   * Moves entries of member `from` to member `to` in one commit (e.g. to fix a Clockify user
   * mapping after the import). With `before`, only entries starting earlier move. Team leaders
   * only. Returns the number of moved entries; nothing is written when it is 0.
   */
  reassignEntries(from: string, to: string, opts?: ReassignOptions): Promise<number>
  /**
   * Adds `deltaMs` (non-zero, at most 24 hours either way) to the start and end of the entries of
   * `login` starting within the range (inclusive), in one commit; entries move to the month file
   * of their new start. Repairs times saved with a wrong time zone. Team leaders only. Returns
   * the number of shifted entries; nothing is written when it is 0. The running timer is kept.
   */
  shiftEntries(login: string, range: DateRange, deltaMs: number): Promise<number>

  /**
   * Data files that could not be fully read in recent reads: records that failed validation, or
   * files that are unreadable (wrong shape, invalid JSON, too large). Updated by every read.
   */
  dataProblems(): DataProblem[]
}

export interface DataProblem {
  path: string
  /** Content version (blob SHA) the problem was found in; a changed file is re-checked. */
  version: string
  /** `records`: some records were skipped; `unreadable`: nothing in the file could be used. */
  kind: 'records' | 'unreadable'
}

export interface RoleMember extends Member, Access {}

export interface TeamRoles {
  members: RoleMember[]
  configured: boolean
}

export interface ImportData {
  workspace: Workspace
  entries: TimeEntry[]
}

/** Minimal file-level store the repository adapter is built on. */
export interface FileStore {
  /** Available only inside a D1 command scoped to the authenticated account. */
  readonly examSchedule?: {
    list(): Promise<Exam[]>
    stage(before: Exam | null, after: Exam | null): void
  }
  /** Snapshot of all file paths → content version (blob SHA). */
  listFiles(fresh?: boolean): Promise<Map<string, string>>
  listFilesAtCurrentHead?(separateRequest?: boolean): Promise<Map<string, string>>
  listTimerFiles?(): Promise<Map<string, string>>
  getObservedTimerVersion?(files?: Map<string, string>): string | undefined
  /** Reads a file; pass a snapshot from listFiles() to read many files consistently. */
  read<T>(path: string, snapshot?: Map<string, string>): Promise<T | null>
  /**
   * Conflict-safe write: `fn` receives the current content (null if absent) and returns the
   * new content. It is re-applied to fresh content on conflicts, so it must be pure.
   */
  write<T>(path: string, fn: (current: T | null) => T, message: string, onCommit?: (version: string) => void): Promise<T>
  /**
   * Writes all files in one commit: either every change is applied or none. `prepare` runs
   * before each attempt (again after a concurrent commit); it may throw to abort and returns
   * the paths to delete in the same commit.
   */
  writeMany(
    files: Map<string, unknown>,
    message: string,
    prepare?: (snapshot: () => Promise<Map<string, string>>) => Promise<string[] | void>,
    onConflict?: () => void,
    observedTimerVersion?: string | true,
  ): Promise<void>
  commitIsolatedProjectDeletion?(files: Map<string, unknown>, expected: Map<string, string>, projectIds: readonly string[]): Promise<void>
  /** Drops any cached snapshot so the next read sees the latest remote state. */
  invalidate(): void
}

export interface Collaborator extends Member {
  /** Admin permission on the data repository (= owner). */
  admin: boolean
}

export interface Identity {
  verifyWorkspace?(fresh?: boolean): Promise<void>
  getCurrentUser(): Promise<Member>
  /** Team members, or null if they cannot be listed with the current credentials. */
  listCollaborators(options?: { all?: boolean; writable?: boolean; fresh?: boolean }): Promise<Collaborator[] | null>
  /** Whether the current user has admin permission on the data repository. */
  isAdmin(fresh?: boolean): Promise<boolean>
}
