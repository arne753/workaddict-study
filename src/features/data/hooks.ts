import {
  skipToken,
  useIsMutating,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryFilters,
  type QueryKey,
  type MutateOptions,
} from '@tanstack/react-query'
import { endOfDay, startOfDay } from '../../domain/zoned'
import { useCallback, useEffect, useMemo } from 'react'
import { can, type Action } from '../../domain/permissions'
import type {
  Access,
  DateRange,
  Member,
  Project,
  Role,
  RunningTimer,
  Tag,
  TimeEntry,
  Workspace,
} from '../../domain/types'
import type { FeatureSuggestionsSnapshot, StorageAdapter, StudyHistorySnapshot, StudyTimerSnapshot, TimerFields, TimerPatch, TimerTarget } from '../../storage'
import { StorageError } from '../../storage/errors'

type StartTimerResult = Awaited<ReturnType<StorageAdapter['startTimer']>>
import { useSessionData } from '../auth/AuthContext'
import { recordTimerStart, timerDeviceKey } from '../tracker/stopOnClose'
import { cloudOrigin } from './cloud'
import { cloudStop } from '../tracker/cloudStop'
import { newId } from '../../domain/ids'
import { stopJournal, type StopRequest, type StopRequestState } from '../tracker/stopRequest'
import { weeklyWrappedEnabled } from '../wrapped/visibility'

export const keys = {
  workspace: ['workspace'] as const,
  members: ['members'] as const,
  entries: ['entries'] as const,
  entriesRange: (r: DateRange) => ['entries', r.from.toISOString(), r.to.toISOString()] as const,
  entriesAll: ['entries', 'all'] as const,
  entryTransition: ['entry-transition'] as const,
  personalPreferences: ['personal-preferences'] as const,
  timers: ['timers'] as const,
  timerWrites: ['own-timer'] as const,
  timerTransition: ['own-timer', 'transition'] as const,
  teamTimerTransition: ['team-timer', 'transition'] as const,
  timerSync: ['timer-sync'] as const,
  dashboardDiagnostics: ['dashboard-diagnostics'] as const,
  featureSuggestions: ['feature-suggestions'] as const,
  syncDiagnostics: ['sync-diagnostics'] as const,
  studyTimerSnapshot: ['study-timer-snapshot'] as const,
  access: ['access'] as const,
  roles: ['roles'] as const,
}

export const TIMER_POLL_MS = 8_000
const HISTORY_POLL_MS = cloudOrigin ? 600_000 : 30_000

export function livePollInterval(failureCount: number, error: unknown, interval: number) {
  const reset = error instanceof StorageError ? error.resetAt?.getTime() : undefined
  return Math.min(2_147_483_647, Math.max(interval * 2 ** Math.min(failureCount, 4), (reset || 0) - Date.now()))
}

// ---- queries ---------------------------------------------------------------

export function useWorkspace() {
  const { adapter } = useSessionData()
  return useQuery({ queryKey: keys.workspace, queryFn: () => adapter.getWorkspace(),
    refetchInterval: (query) => livePollInterval(query.state.fetchFailureCount, query.state.error, cloudOrigin ? 600_000 : 60_000) })
}

export function useMembers({ enabled = true }: { enabled?: boolean } = {}) {
  const { adapter } = useSessionData()
  return useQuery({
    queryKey: keys.members,
    queryFn: () => adapter.listMembers(),
    staleTime: 5 * 60_000,
    enabled,
  })
}

export function useEntries(range: DateRange, { enabled = true }: { enabled?: boolean } = {}) {
  const { adapter } = useSessionData()
  return useQuery({
    queryKey: keys.entriesRange(range),
    queryFn: () => adapter.listEntries(range),
    enabled,
    placeholderData: (prev) => prev,
    // Pick up entries created on other devices (e.g. a timer stopped elsewhere). Cheap: one head
    // request when nothing changed; unchanged files are served from the blob-SHA cache.
    refetchInterval: (query) => livePollInterval(query.state.fetchFailureCount, query.state.error, HISTORY_POLL_MS),
    retry: false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
  })
}

/** Entries of all members starting today (local time); refreshed with the timers. */
export function useTodayEntries() {
  const day = startOfDay(new Date()).getTime()
  const range = useMemo(() => ({ from: new Date(day), to: endOfDay(day) }), [day])
  return useEntries(range)
}

type ConfirmedStudyHistory = Omit<StudyHistorySnapshot, 'timerRevision'> & { timerRevision?: string; timerEpoch?: number }
type ObservedStudyTimers = StudyTimerSnapshot & { timerEpoch: number; disappeared: ReadonlyMap<number, number> }
const studyTimerEpochs = new WeakMap<QueryClient, number>()
const confirmedTimerPolls = new WeakMap<QueryClient, Pick<RunningTimer, 'login' | 'id' | 'start'>[]>()
const studyTimerDisappearances = new WeakMap<QueryClient, ReadonlyMap<number, number>>()
const completedStops = new WeakMap<QueryClient, Set<string>>()
const stoppedTimerKey = (login: string, id: string) => `${login}:${id}`

const allEntriesQuery = (adapter: StorageAdapter, cache: QueryClient, observeSuggestions = false) => ({
  queryKey: keys.entriesAll,
  structuralSharing: !weeklyWrappedEnabled,
  queryFn: async (): Promise<ConfirmedStudyHistory> => {
    if (!weeklyWrappedEnabled && !observeSuggestions) return { entries: await adapter.listAllEntries() }
    const observed = weeklyWrappedEnabled ? cache.getQueryData<ObservedStudyTimers>(keys.studyTimerSnapshot) : undefined
    const cached = cache.getQueryData<ConfirmedStudyHistory>(keys.entriesAll)
    const fresh = !!observed && (cached?.timerRevision !== observed.timerRevision || cached?.timerEpoch !== observed.timerEpoch)
    const history = await adapter.listStudyHistory(fresh)
    const board = cache.getQueryState<FeatureSuggestionsSnapshot>(keys.featureSuggestions)
    if (board && history.featureSuggestionsRevision !== undefined &&
        (board.status === 'error' || board.data?.revision !== history.featureSuggestionsRevision)) {
      void cache.invalidateQueries({ queryKey: keys.featureSuggestions })
    }
    if (cached?.displayNameRevision !== undefined && cached.displayNameRevision !== history.displayNameRevision) {
      void cache.invalidateQueries({ queryKey: keys.members })
      void cache.invalidateQueries({ queryKey: keys.roles })
    }
    return { ...history, timerEpoch: observed?.timerEpoch ?? 0 }
  },
})

/** Every entry of every member. `enabled: false` only reads what is already cached. */
export function useAllEntries({ enabled = true, live = false, observeSuggestions = false }: {
  enabled?: boolean
  live?: boolean
  observeSuggestions?: boolean
} = {}) {
  const { adapter } = useSessionData()
  const cache = useQueryClient()
  const query = useQuery({
    ...allEntriesQuery(adapter, cache, observeSuggestions), enabled,
    refetchInterval: live
      ? (query) => livePollInterval(query.state.fetchFailureCount, query.state.error, HISTORY_POLL_MS)
      : false,
    refetchIntervalInBackground: false,
    retry: live ? (cloudOrigin ? (count, error) => count < 2 && error instanceof StorageError && error.kind === 'conflict' : false) : undefined,
  })
  return { ...query, data: query.data?.entries, timerRevision: query.data?.timerRevision, timerEpoch: query.data?.timerEpoch,
    historyRevision: query.data?.historyRevision, preferenceRevision: query.data?.preferenceRevision,
    wrappedAwardsRevision: query.data?.wrappedAwardsRevision }
}

/** Loads all entries outside of render (e.g. before a confirmation), sharing the query cache. */
export function useFetchAllEntries() {
  const queryClient = useQueryClient()
  const { adapter } = useSessionData()
  return useCallback(async () => (await queryClient.fetchQuery(allEntriesQuery(adapter, queryClient))).entries, [queryClient, adapter])
}

/** Whether all entries are already in the query cache (e.g. after visiting Reassign entries). */
export function useHasAllEntries() {
  return useQueryClient().getQueryData(keys.entriesAll) !== undefined
}

type TimerPatchWrite = { kind: 'patch'; timerId?: string; patch: TimerPatch }
type TimerWrite = TimerPatchWrite |
  { kind: 'start'; timer: RunningTimer; observed?: string } |
  ({ kind: 'stop' } & StopRequest) |
  { kind: 'discard'; timerId: string }

export function useTimers() {
  const { adapter, user } = useSessionData()
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: keys.timers,
    queryFn: async ({ signal }) => {
      const observed = weeklyWrappedEnabled ? await adapter.listStudyTimers() : undefined
      const fetched = observed?.timers ?? await adapter.listTimers()
      const stopped = completedStops.get(qc)
      const timers = stopped ? fetched.filter(({ login, id }) => !stopped.has(stoppedTimerKey(login, id))) : fetched
      if (signal.aborted) return timers
      const previous = observed && qc.getQueryData<ObservedStudyTimers>(keys.studyTimerSnapshot)
      const current = new Map(timers.map((timer) => [timer.login, timer.id]))
      const previousTimers = confirmedTimerPolls.get(qc) ?? []
      const disappeared = previousTimers.filter((timer) => current.get(timer.login) !== timer.id)
      if (observed) {
        const lastEpoch = studyTimerEpochs.get(qc)
        const timerEpoch = lastEpoch === undefined ? 0 : lastEpoch + Number(previous?.timerRevision !== observed.timerRevision)
        studyTimerEpochs.set(qc, timerEpoch)
        let changes = studyTimerDisappearances.get(qc) ?? new Map<number, number>()
        if (disappeared.length) {
          changes = new Map([...changes, ...disappeared.map(({ start }) => [Date.parse(start), timerEpoch] as const)])
          studyTimerDisappearances.set(qc, changes)
        }
        qc.setQueryData<ObservedStudyTimers>(keys.studyTimerSnapshot, { ...observed, timers, timerEpoch, disappeared: changes })
      }
      qc.setQueryData(keys.timerSync, Date.now())
      confirmedTimerPolls.set(qc, timers.map(({ login, id, start }) => ({ login, id, start })))
      if (disappeared.length) {
        // A D1 timer disappearance and the matching entry arrive at one revision.
        if (!cloudOrigin) adapter.invalidateEntrySnapshot()
        void qc.invalidateQueries(entryQueries(disappeared.map(({ start }) => start)))
      }
      return timers
    },
    refetchInterval: (query) => livePollInterval(query.state.fetchFailureCount, query.state.error, cloudOrigin ? 600_000 : TIMER_POLL_MS),
    staleTime: TIMER_POLL_MS,
    retry: false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
  })
  const pending = useMutationState({
    filters: { mutationKey: keys.timerWrites, status: 'pending' },
    select: (mutation) => mutation.state.variables as TimerWrite,
  })
  const confirmed = query.data
  const login = user.login
  const data = useMemo(() => {
    if (!pending.length) return confirmed
    const own = confirmed?.find((timer) => timer.login === login)
    let timer = own
    for (const change of pending) {
      if (change.kind === 'start') timer = change.timer
      else if (timer && (change.timerId === undefined || timer.id === change.timerId)) {
        timer = change.kind === 'patch' ? { ...timer, ...change.patch } : undefined
      }
    }
    return timer === own ? confirmed : [
      ...(confirmed ?? []).filter((item) => item.login !== login), ...(timer ? [timer] : []),
    ]
  }, [confirmed, pending, login])
  return { data, confirmed, hasSnapshot: confirmed !== undefined, isPending: query.isPending, isSuccess: query.isSuccess,
    isError: query.isError, error: query.error, isPaused: query.isPaused }
}

export function useStudyTimerSnapshot() {
  return useQuery<ObservedStudyTimers>({ queryKey: keys.studyTimerSnapshot, queryFn: skipToken, enabled: false }).data
}

export function useLastTimerSync() {
  return useQuery<number>({ queryKey: keys.timerSync, queryFn: skipToken, enabled: false }).data
}

export function useMyTimer(): RunningTimer | null {
  const { user } = useSessionData()
  const { data } = useTimers()
  return data?.find((t) => t.login === user.login) ?? null
}

/** Id → object lookups; unknown ids (deleted items) resolve to undefined. */
export function useLookups() {
  const { data: ws, error: workspaceError, isPaused: workspacePaused } = useWorkspace()
  const { data: members, error: membersError, isPaused: membersPaused } = useMembers()
  const error = workspaceError ?? membersError
  const isPaused = workspacePaused || membersPaused
  return useMemo(() => {
    const projects = new Map<string, Project>((ws?.projects ?? []).map((p) => [p.id, p]))
    const tags = new Map<string, Tag>((ws?.tags ?? []).map((t) => [t.id, t]))
    const memberMap = new Map<string, Member>((members ?? []).map((m) => [m.login, m]))
    return {
      workspace: ws,
      members: members ?? [],
      membersLoaded: members !== undefined,
      error,
      isPaused,
      project: (id: string | null) => (id ? projects.get(id) : undefined),
      tag: (id: string) => tags.get(id),
      member: (login: string): Member => memberMap.get(login) ?? { login, avatarUrl: null },
    }
  }, [ws, members, error, isPaused])
}

// ---- optimistic cache helpers ---------------------------------------------

type Snapshot = [QueryKey, unknown][]

async function snapshot(qc: QueryClient, key: QueryKey): Promise<Snapshot> {
  await qc.cancelQueries({ queryKey: key })
  return qc.getQueriesData({ queryKey: key })
}

function restore(qc: QueryClient, snap: Snapshot | undefined) {
  snap?.forEach(([k, v]) => qc.setQueryData(k, v))
}

export function patchEntries(qc: QueryClient, fn: (list: TimeEntry[]) => TimeEntry[], filter: QueryFilters = { queryKey: keys.entries }) {
  for (const [key, value] of qc.getQueriesData<TimeEntry[] | ConfirmedStudyHistory>(filter)) {
    if (!value) continue
    if (!Array.isArray(value)) {
      qc.setQueryData(key, { ...value, entries: fn(value.entries) })
      continue
    }
    const updated = fn(value)
    const [, from, to] = key
    if (typeof from === 'string' && typeof to === 'string') {
      const lower = Date.parse(from)
      const upper = Date.parse(to)
      qc.setQueryData(key, updated.filter((entry) => {
        const start = Date.parse(entry.start)
        return start >= lower && start <= upper
      }))
    } else {
      qc.setQueryData(key, updated)
    }
  }
}

const upsert = (e: TimeEntry) => (list: TimeEntry[]) => [...list.filter((x) => x.id !== e.id), e]

function entryQueries(starts: string[]) {
  const dates = starts.map((start) => Date.parse(start))
  return { queryKey: keys.entries, predicate: ({ queryKey }: { queryKey: QueryKey }) => {
    const [, from, to] = queryKey
    return typeof from !== 'string' || typeof to !== 'string' || dates.some((date) =>
      date >= Date.parse(from) && date <= Date.parse(to))
  } }
}

async function confirmEntry(qc: QueryClient, entry: TimeEntry, previousStart?: string) {
  const filter = entryQueries(previousStart ? [entry.start, previousStart] : [entry.start])
  await qc.cancelQueries(filter)
  patchEntries(qc, upsert(entry), filter)
  const observed = weeklyWrappedEnabled ? qc.getQueryData<ObservedStudyTimers>(keys.studyTimerSnapshot) : undefined
  const cached = observed && qc.getQueryData<ConfirmedStudyHistory>(keys.entriesAll)
  const reconcile = observed && (cached?.timerRevision !== observed.timerRevision || cached?.timerEpoch !== observed.timerEpoch)
  void qc.invalidateQueries({ ...filter, predicate: (query) => filter.predicate(query) &&
    (query.state.data === undefined || Boolean(reconcile && query.queryKey[1] === keys.entriesAll[1])) })
}

// ---- mutations -------------------------------------------------------------

/**
 * Feedback for mutations whose calling component may unmount mid-flight (the optimistic timer
 * update swaps the timer bar's idle/running views). Hook-level callbacks still run after unmount;
 * per-call `mutate(…, { onError })` callbacks would be dropped.
 */
export interface MutationFeedback<T> {
  onSuccess?: (result: T) => void
  onError?: (error: unknown) => void
}

export function useSaveEntry() {
  const { adapter } = useSessionData()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ entry, previousStart }: { entry: TimeEntry; previousStart?: string }) =>
      adapter.saveEntry(entry, previousStart),
    onSuccess: (entry, { previousStart }) => confirmEntry(qc, entry, previousStart),
    onError: (_error, { entry, previousStart }) => {
      void qc.invalidateQueries(entryQueries(previousStart ? [entry.start, previousStart] : [entry.start]))
    },
  })
}

/** Creates several new entries in one commit (e.g. the same time for several members). */
export function useSaveEntries() {
  const { adapter } = useSessionData()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (entries: TimeEntry[]) => adapter.saveEntries(entries),
    onSuccess: (entries) => {
      patchEntries(qc, (list) => entries.reduce((l, e) => upsert(e)(l), list))
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: keys.entries })
    },
  })
}

export function useDeleteEntry(feedback?: MutationFeedback<void>) {
  const { adapter } = useSessionData()
  const qc = useQueryClient()
  return useMutation({
    mutationKey: keys.entryTransition,
    mutationFn: (entry: TimeEntry) => adapter.deleteEntry(entry),
    onMutate: async (entry) => {
      const snap = await snapshot(qc, keys.entries)
      patchEntries(qc, (list) => list.filter((x) => x.id !== entry.id))
      return snap
    },
    onSuccess: () => feedback?.onSuccess?.(),
    onError: (e, _v, snap) => {
      restore(qc, snap)
      feedback?.onError?.(e)
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.entries }),
  })
}

/** Replaces (or removes) the cached timer of `login`. */
function replaceTimer(qc: QueryClient, login: string, timer: RunningTimer | null) {
  qc.setQueryData<RunningTimer[]>(keys.timers, (old) => [
    ...(old ?? []).filter((t) => t.login !== login),
    ...(timer ? [timer] : []),
  ])
}

const timerScope = (login: string) => ({ id: `own-timer:${login}` })

export function useTimerTransitionPending() {
  const { adapter, session } = useSessionData()
  const mutating = useIsMutating({ mutationKey: keys.timerTransition })
  const stop = useTimerStopState()
  return mutating > 0 || stop?.status === 'pending' || stop?.status === 'accepted' || (session.mode === 'github' && !adapter.readOnly && stop === undefined)
}

export function usePendingTimerHistoryStart(timers: readonly RunningTimer[] | undefined) {
  const { user } = useSessionData()
  const timerStart = (login: string) => {
    if (!timers) return -Infinity
    const timer = timers.find((item) => item.login === login)
    return timer ? Date.parse(timer.start) : Infinity
  }
  const own = useMutationState({ filters: { mutationKey: keys.timerWrites, status: 'pending' },
    select: ({ state }) => state.variables as TimerWrite })
  const team = useMutationState({ filters: { mutationKey: keys.teamTimerTransition, status: 'pending' },
    select: ({ state }) => state.variables as TimerTarget | StopRequest })
  const entries = useMutationState({ filters: { mutationKey: keys.entryTransition, status: 'pending' },
    select: ({ state }) => state.variables as TimeEntry })
  const ownStart = own.map((change) => {
    const start = change.kind === 'start' ? change.timer.start : change.kind === 'patch' ? change.patch.start : undefined
    return Math.min(timerStart(user.login), start ? Date.parse(start) : Infinity)
  })
  const teamStart = team.map((change) => 'login' in change ? timerStart(change.login) : Date.parse(change.start))
  const pendingEntryStart = Math.min(...entries.map((entry) => Date.parse(entry.start)))
  return { pendingStart: Math.min(...ownStart, ...teamStart, pendingEntryStart), pendingEntryStart }
}

export function useStartTimer(feedback?: MutationFeedback<StartTimerResult>) {
  const { adapter, user, session } = useSessionData()
  const qc = useQueryClient()
  const { mutate } = useMutation({
    mutationKey: keys.timerTransition,
    scope: timerScope(user.login),
    mutationFn: ({ timer, observed }: Extract<TimerWrite, { kind: 'start' }>) => cloudOrigin
      ? adapter.startTimer(timer, new Date(timer.start), observed)
      : adapter.startTimer(timer, new Date(timer.start)),
    onSuccess: async (res) => {
      await qc.cancelQueries({ queryKey: keys.timers })
      recordTimerStart(timerDeviceKey(session), res.timer.id)
      replaceTimer(qc, user.login, res.timer)
      if (res.stopped) await confirmEntry(qc, res.stopped)
      feedback?.onSuccess?.(res)
    },
    onError: (e) => {
      feedback?.onError?.(e)
      void qc.invalidateQueries({ queryKey: keys.timers })
      void qc.invalidateQueries({ queryKey: keys.entries })
    },
  })
  return useCallback((fields: TimerFields) => {
    const stop = qc.getQueryData<StopRequestState | null>(stopStateKey)
    if (qc.isMutating({ mutationKey: keys.timerTransition }) || stop ||
        (session.mode === 'github' && stop === undefined)) return
    const observed = qc.getQueryData<RunningTimer[]>(keys.timers)?.find((item) => item.login === user.login)?.id
    mutate({ kind: 'start', observed, timer: { ...fields, id: 'pending', login: user.login, start: new Date().toISOString() } })
  }, [mutate, qc, session.mode, user.login])
}

const stopStateKey = ['timer-stop-request'] as const
const teamStopKey = ['team-timer-stop-request'] as const

function clearStopState(qc: QueryClient, timerId: string, stopStateKey: QueryKey) {
  qc.setQueryData<StopRequestState | null>(stopStateKey, (old) => old?.request.timerId === timerId ? null : old)
}

function hasCompletedStop(qc: QueryClient, login: string, timerId: string) {
  return completedStops.get(qc)?.has(stoppedTimerKey(login, timerId))
}

async function confirmStoppedTimer(qc: QueryClient, login: string, timerId: string) {
  const stopped = completedStops.get(qc) ?? new Set<string>()
  stopped.add(stoppedTimerKey(login, timerId))
  completedStops.set(qc, stopped)
  await qc.cancelQueries({ queryKey: keys.timers })
  qc.setQueryData<RunningTimer[]>(keys.timers, (old) => old?.filter((timer) => timer.login !== login || timer.id !== timerId))
}

export function useTimerStopState(team = false) {
  return useQuery<StopRequestState | null>({
    queryKey: team ? teamStopKey : stopStateKey, queryFn: skipToken, enabled: false,
  }).data
}

export function useRecoverTimerStop(submit: (request: StopRequest) => void, team = false) {
  const stateKey = team ? teamStopKey : stopStateKey
  const { adapter, session, user, profileId } = useSessionData()
  const qc = useQueryClient()
  useEffect(() => {
    if (session.mode !== 'github' || adapter.readOnly) return
    let active = true
    const journal = stopJournal(session, user.login, profileId, team)
    void journal.then(async (storage) => {
      if (!active || qc.getQueryData(stateKey) !== undefined) return
      const stored = (await storage?.read()) ?? null
      if (!active || qc.getQueryData(stateKey) !== undefined) return
      if (stored && stored.status !== 'failed' && !hasCompletedStop(qc, stored.request.targetLogin ?? user.login, stored.request.timerId)) {
        submit(stored.request)
      } else {
        qc.setQueryData(stateKey, stored?.status === 'failed' ? stored : null)
      }
    })

    const sync = async (event: StorageEvent) => {
      const storage = await journal
      if (!storage || event.key !== storage.storageKey) return
      if (event.newValue) {
        const next = await storage.decode(event.newValue)
        if (!active || storage.current() !== event.newValue || qc.isMutating({ mutationKey: team ? keys.teamTimerTransition : keys.timerTransition })) return
        if (next && !hasCompletedStop(qc, next.request.targetLogin ?? user.login, next.request.timerId)) {
          qc.setQueryData(stateKey, next.status === 'pending' || next.status === 'accepted' ? { ...next, status: 'peer' } : next)
        } else if (event.newValue === 'dismissed' && event.oldValue) {
          const old = await storage.decode(event.oldValue)
          if (old && storage.current() === event.newValue) clearStopState(qc, old.request.timerId, stateKey)
        }
        return
      }
      if (!event.oldValue) return
      const completed = (await storage.decode(event.oldValue))?.request
      if (!active || !completed) return
      clearStopState(qc, completed.timerId, stateKey)
      await confirmStoppedTimer(qc, completed.targetLogin ?? user.login, completed.timerId)
      if (active) {
        adapter.invalidateEntrySnapshot()
        void qc.invalidateQueries(entryQueries([completed.edits?.start ?? completed.start]))
      }
    }
    window.addEventListener('storage', sync)
    return () => {
      active = false
      window.removeEventListener('storage', sync)
    }
  }, [adapter, session, profileId, qc, submit, user.login, team, stateKey])
}

export function useStopTimer(feedback?: MutationFeedback<TimeEntry | null> & { onSynced?: (id: string) => void }, team = false) {
  const stateKey = team ? teamStopKey : stopStateKey
  const transition = team ? keys.teamTimerTransition : keys.timerTransition
  const { adapter, session, user, profileId } = useSessionData()
  const qc = useQueryClient()
  const { mutate } = useMutation({
    mutationKey: transition,
    scope: timerScope(team ? user.login + ':team' : user.login),
    networkMode: 'always',
    mutationFn: async (request: Extract<TimerWrite, { kind: 'stop' }>) => {
      const { end, timerId, description, edits, start, observedVersion, targetLogin } = request
      const result = cloudOrigin ? 'direct' : await cloudStop(session, user.login, request, async () => {
        if (hasCompletedStop(qc, targetLogin ?? user.login, timerId)) return
        const accepted: StopRequestState = { request: { ...request, accepted: true }, status: 'accepted' }
        qc.setQueryData(stateKey, accepted)
        await (await stopJournal(session, user.login, profileId, team))?.write(accepted, request)
      })
      if (result !== 'direct') return result
      return adapter.stopTimer(new Date(end), { login: targetLogin ?? user.login, timerId }, description,
        { ...(cloudOrigin && { operation: request.id }), edits, originalStart: targetLogin ? undefined : start, ownerLookupStart: targetLogin ? start : undefined, observedVersion })
    },
    onSuccess: async (result, request) => {
      if (result === 'delayed' || result === 'failed') {
        if (hasCompletedStop(qc, request.targetLogin ?? user.login, request.timerId)) return
        // A terminal receipt is immutable. Explicit retry gets a fresh operation with the same end.
        const next: StopRequestState = { status: result, request: result === 'failed' ? { ...request, accepted: false, id: newId() } : { ...request, accepted: true } }
        qc.setQueryData(stateKey, next)
        await (await stopJournal(session, user.login, profileId, team))?.write(next, request)
        return
      }
      const entry = typeof result === 'string' ? null : result
      await confirmStoppedTimer(qc, request.targetLogin ?? user.login, request.timerId)
      await (await stopJournal(session, user.login, profileId, team))?.write(null, request)
      clearStopState(qc, request.timerId, stateKey)
      if (entry) await confirmEntry(qc, entry)
      else {
        adapter.invalidateEntrySnapshot()
        void qc.invalidateQueries({ queryKey: keys.timers })
        void qc.invalidateQueries({ queryKey: keys.entries })
      }
      if (result === 'saved') feedback?.onSynced?.(request.timerId)
      else feedback?.onSuccess?.(entry)
    },
    onError: async (e, request) => {
      const journal = await stopJournal(session, user.login, profileId, team)
      if (hasCompletedStop(qc, request.targetLogin ?? user.login, request.timerId)) {
        clearStopState(qc, request.timerId, stateKey)
        await journal?.write(null, request)
        return
      }
      if (team && e instanceof StorageError && ['forbidden', 'forbiddenRole'].includes(e.kind)) {
        // Permission denied before acceptance. A dismissal is not a completed stop.
        await journal?.dismiss(request)
        clearStopState(qc, request.timerId, stateKey)
        feedback?.onError?.(e)
        return
      }
      const failed: StopRequestState = { status: request.accepted ? 'delayed' : 'failed', request }
      qc.setQueryData(stateKey, failed)
      await journal?.write(failed, request)
      if (hasCompletedStop(qc, request.targetLogin ?? user.login, request.timerId)) {
        await journal?.write(null, request)
        return
      }
      feedback?.onError?.(e)
      void qc.invalidateQueries({ queryKey: keys.timers })
      void qc.invalidateQueries({ queryKey: keys.entries })
    },
  })
  return useCallback((requested: StopRequest, replaceFailed = false) => {
    if (adapter.readOnly || requested.timerId === 'pending' || qc.isMutating({ mutationKey: transition })) return
    if (hasCompletedStop(qc, requested.targetLogin ?? user.login, requested.timerId)) return
    const local = qc.getQueryData<StopRequestState | null>(stateKey)
    if (local && (local.status === 'pending' || local.status === 'accepted' || local.request.timerId !== requested.timerId)) return
    qc.setQueryData<StopRequestState>(stateKey, { request: requested, status: 'pending' })
    void stopJournal(session, user.login, profileId, team).then(async (storage) => {
      const saved = await storage?.read()
      if (saved && saved.request.timerId !== requested.timerId) {
        qc.setQueryData(stateKey, saved.status === 'pending' || saved.status === 'accepted'
          ? { ...saved, status: saved.request.accepted ? 'delayed' : 'failed' } : saved)
        return
      }
      const previous = [saved, local].find((state) => state?.request.timerId === requested.timerId)
      const request = previous && !(previous.status === 'failed' && replaceFailed) ? previous.request : requested
      if (hasCompletedStop(qc, request.targetLogin ?? user.login, request.timerId)) return
      const pending: StopRequestState = { request, status: request.accepted ? 'accepted' : 'pending' }
      await storage?.write(pending)
      if (hasCompletedStop(qc, request.targetLogin ?? user.login, request.timerId)) {
        await storage?.write(null, request)
        return
      }
      qc.setQueryData(stateKey, pending)
      mutate({ ...request, kind: 'stop' })
    })
  }, [adapter.readOnly, mutate, qc, session, profileId, user.login, team, stateKey, transition])
}

export function useUpdateTimer(expectedId?: string) {
  const { adapter, user } = useSessionData()
  const qc = useQueryClient()
  const mutation = useMutation({
    mutationKey: [...keys.timerWrites, 'patch'],
    scope: timerScope(user.login),
    networkMode: 'always',
    mutationFn: ({ patch, timerId }: TimerPatchWrite) => adapter.updateTimer(patch, timerId),
    onSuccess: async (saved, { timerId }) => {
      if (!saved) {
        void qc.invalidateQueries({ queryKey: keys.timers })
        return
      }
      await qc.cancelQueries({ queryKey: keys.timers })
      qc.setQueryData<RunningTimer[]>(keys.timers, (old) => old?.map((timer) =>
        timer.login === user.login && timer.id === (timerId ?? saved.id) ? saved : timer))
    },
    onError: () => { void qc.invalidateQueries({ queryKey: keys.timers }) },
  })
  type Options = MutateOptions<RunningTimer | null, Error, TimerPatchWrite, unknown>
  return { ...mutation,
    mutate: (patch: TimerPatch, options?: Options) => mutation.mutate({ kind: 'patch', timerId: expectedId, patch }, options),
    mutateAsync: (patch: TimerPatch) => mutation.mutateAsync({ kind: 'patch', timerId: expectedId, patch }),
  }
}

export function useDiscardTimer(feedback?: MutationFeedback<void>) {
  const { adapter, user } = useSessionData()
  const qc = useQueryClient()
  return useMutation({
    mutationKey: keys.timerTransition,
    scope: timerScope(user.login),
    mutationFn: ({ timerId }: Extract<TimerWrite, { kind: 'discard' }>) => adapter.discardTimer({ login: user.login, timerId }),
    onSuccess: async (cleared, { timerId }) => {
      await qc.cancelQueries({ queryKey: keys.timers })
      qc.setQueryData<RunningTimer[]>(keys.timers, (old) => old?.filter((timer) => timer.login !== user.login || timer.id !== timerId))
      void qc.invalidateQueries({ queryKey: keys.timers })
      if (!cleared) void qc.invalidateQueries({ queryKey: keys.entries })
      feedback?.onSuccess?.()
    },
    onError: (e) => {
      feedback?.onError?.(e)
      void qc.invalidateQueries({ queryKey: keys.timers })
    },
  })
}

async function hideTeamTimer(qc: QueryClient, target: TimerTarget) {
  await qc.cancelQueries({ queryKey: keys.timers })
  const saved = qc.getQueryData<RunningTimer[]>(keys.timers)?.find((timer) =>
    timer.login === target.login && timer.id === target.timerId)
  if (saved) replaceTimer(qc, target.login, null)
  return saved
}

function restoreTeamTimer(qc: QueryClient, saved: RunningTimer | undefined) {
  if (!saved || hasCompletedStop(qc, saved.login, saved.id)) return
  qc.setQueryData<RunningTimer[]>(keys.timers, (old) =>
    old?.some(({ login }) => login === saved.login) ? old : [...(old ?? []), saved])
}

/** Discards another member's timer; resolves to false when it was already gone or replaced. */
export function useDiscardOthersTimer(feedback?: MutationFeedback<boolean>) {
  const { adapter } = useSessionData()
  const qc = useQueryClient()
  return useMutation({
    mutationKey: keys.teamTimerTransition,
    mutationFn: (target: TimerTarget) => adapter.discardTimer(target),
    onMutate: (target) => hideTeamTimer(qc, target),
    onSuccess: (cleared) => feedback?.onSuccess?.(cleared),
    onError: (e, _v, saved) => {
      restoreTeamTimer(qc, saved)
      feedback?.onError?.(e)
    },
    onSettled: (cleared) => {
      if (cleared === false) void qc.invalidateQueries({ queryKey: keys.entries })
      return qc.invalidateQueries({ queryKey: keys.timers })
    },
  })
}

export function useUpdateWorkspace({ optimistic = true }: { optimistic?: boolean } = {}) {
  const { adapter } = useSessionData()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ fn, summary, strict }: { fn: (ws: Workspace) => Workspace; summary: string; strict?: boolean }) =>
      adapter.updateWorkspace(fn, summary, strict),
    onMutate: async ({ fn }) => {
      if (!optimistic) {
        await qc.cancelQueries({ queryKey: keys.workspace })
        return
      }
      const snap = await snapshot(qc, keys.workspace)
      qc.setQueryData<Workspace>(keys.workspace, (old) => (old ? fn(old) : old))
      return snap
    },
    onSuccess: (ws) => qc.setQueryData(keys.workspace, ws),
    onError: (_e, _v, snap) => restore(qc, snap),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.workspace }),
  })
}

export function useSetTeamTimeZone(feedback?: MutationFeedback<void>) {
  const { adapter } = useSessionData()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (zone: string | null) => adapter.setTeamTimeZone(zone),
    onSuccess: () => feedback?.onSuccess?.(undefined),
    onError: (e) => feedback?.onError?.(e),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.workspace }),
  })
}

export function useSetMarkAiEntries(feedback?: MutationFeedback<void>) {
  const { adapter } = useSessionData()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (on: boolean) => adapter.setMarkAiEntries(on),
    onSuccess: () => feedback?.onSuccess?.(undefined),
    onError: (e) => feedback?.onError?.(e),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.workspace }),
  })
}

// ---- roles -----------------------------------------------------------------

/**
 * The current user's role and permissions. Until it is loaded, the user is treated as a worker
 * (least privilege); the storage layer enforces the same checks on every write.
 */
export function useAccess({ enabled = true }: { enabled?: boolean } = {}) {
  const { adapter, user } = useSessionData()
  const { data, isPending, isError, error } = useQuery({
    queryKey: keys.access,
    enabled,
    queryFn: () => adapter.getAccess(),
    refetchInterval: HISTORY_POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
  })
  return useMemo(() => {
    const access: Access = data ?? { login: user.login, role: 'worker', owner: false }
    return { ...access, isPending, isError, error, can: (action: Action) => can(access, action) }
  }, [data, isPending, isError, error, user.login])
}

export function useTeamRoles(opts?: { enabled?: boolean }) {
  const { adapter } = useSessionData()
  return useQuery({
    queryKey: keys.roles,
    queryFn: () => adapter.listRoles(),
    enabled: opts?.enabled ?? true,
  })
}

export function useSetRole(feedback?: MutationFeedback<void>) {
  const { adapter } = useSessionData()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ login, role }: { login: string; role: Role }) => adapter.setRole(login, role),
    onSuccess: () => feedback?.onSuccess?.(undefined),
    onError: (e) => feedback?.onError?.(e),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: keys.roles })
      void qc.invalidateQueries({ queryKey: keys.access })
    },
  })
}
