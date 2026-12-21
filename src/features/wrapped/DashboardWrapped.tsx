import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { keepPreviousData, skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Workspace } from '../../domain/types'
import type { WrappedTrophyAward } from '../../domain/weeklyWrapped'
import { addWrappedAwards, lifetimeTrophyCounts, type LifetimeTrophyCounts } from '../../domain/lifetimeTrophies'
import { FIRST_COMEBACK_MEMBERSHIP_WEEK } from '../../domain/comeback'
import { FIRST_OVERNIGHT_NIGHT_OWL_WEEK_ID, FIRST_WORDS_AND_DOORZETTER_WEEK_ID } from '../../domain/wrappedAwardIds'
import { publishedStudyWeek, usesCompletedWrappedSessions, WRAPPED_RECOVERY_WEEK_ID, wrappedTimerSignature, wrappedWeekFromId, wrappedWeekId, type WrappedWeek } from '../../domain/wrappedWeek'
import { isStorageError } from '../../storage/errors'
import type { WrappedTrophySnapshot } from '../../storage/types'
import { useSessionData } from '../auth/AuthContext'
import { keys, useMembers, usePendingTimerHistoryStart, useStudyTimerSnapshot, type useAllEntries, type useTimers } from '../data/hooks'
import WrappedEntry from './WrappedEntry'
import { useWrappedReleaseClock } from './useWrappedReleaseClock'
import { useWrappedViewed } from './useWrappedViewed'

const accessDenied = (error: unknown) => isStorageError(error) && ['auth', 'forbidden', 'notFound', 'publicRepo'].includes(error.kind)
const EMPTY_ROSTER: ReadonlySet<string> = new Set()

function unlockedAwards(snapshot: WrappedTrophySnapshot | null, ownLogin: string, ownViewed: boolean, membershipRevision: string | undefined) {
  const unlocked = new Map<string, WrappedTrophyAward[]>()
  if (!snapshot) return unlocked
  const viewed = new Set(snapshot.viewed)
  if (ownViewed) viewed.add(ownLogin)
  for (const award of snapshot.awards) {
    const login = award.winner.login.toLowerCase()
    if (!viewed.has(login)) continue
    if (award.id === 'comeback' && snapshot.weekId >= FIRST_COMEBACK_MEMBERSHIP_WEEK &&
        (membershipRevision === undefined || membershipRevision !== snapshot.membershipRevision)) continue
    const current = unlocked.get(login)
    if (current) current.push(award)
    else unlocked.set(login, [award])
  }
  return unlocked
}

export default memo(function DashboardWrapped({ workspace, history, timers, ready, blocked, historyBlocked, unauthorized, paused, children }: {
  workspace: Workspace
  history: ReturnType<typeof useAllEntries>
  timers: ReturnType<typeof useTimers>
  ready: boolean
  blocked: boolean
  historyBlocked: boolean
  unauthorized: boolean
  paused: boolean
  children: (trophies: ReadonlyMap<string, readonly WrappedTrophyAward[]>, lifetime: ReadonlyMap<string, LifetimeTrophyCounts> | undefined,
    weekId: string) => ReactNode
}) {
  const { adapter, user } = useSessionData()
  const cache = useQueryClient()
  const zone = workspace.timeZone ?? 'UTC'
  const now = useWrappedReleaseClock(zone)
  const weekId = useMemo(() => wrappedWeekId(publishedStudyWeek(now, zone)), [now, zone])
  const completedOnly = usesCompletedWrappedSessions(weekId)
  const week = useMemo(() => wrappedWeekFromId(weekId, zone)!, [weekId, zone])
  const view = useWrappedViewed(week)
  const recapTimers = useStudyTimerSnapshot()
  const { pendingStart, pendingEntryStart } = usePendingTimerHistoryStart(timers.confirmed)
  const attemptedRecapRefresh = useRef<number | undefined>(undefined)
  const matchingRecapHistory = recapTimers && recapTimers.timerRevision === history.timerRevision && recapTimers.timerEpoch === history.timerEpoch
  const mismatchedRevision = recapTimers && history.timerRevision !== undefined && !matchingRecapHistory ? recapTimers.timerEpoch : undefined
  const { refetch: refreshHistory, isFetching: fetchingHistory, isError: historyFailed, fetchStatus: historyFetchStatus } = history
  useEffect(() => {
    if (mismatchedRevision === undefined) {
      attemptedRecapRefresh.current = undefined
      return
    }
    if (fetchingHistory || historyFailed || historyFetchStatus === 'paused' ||
        attemptedRecapRefresh.current === mismatchedRevision) return
    attemptedRecapRefresh.current = mismatchedRevision
    void refreshHistory({ cancelRefetch: false })
  }, [mismatchedRevision, fetchingHistory, historyFailed, historyFetchStatus, refreshHistory])
  const problems = adapter.dataProblems()
  const dataProblem = problems.some(({ path }) => path === 'workspace.json' || path.startsWith('entries/'))
  const timerProblem = problems.some(({ path }) => path.startsWith('timers/'))
  const { data: pinnedTimers } = useQuery({
    queryKey: ['wrapped-history-timers', history.timerRevision],
    queryFn: history.timerRevision === undefined ? skipToken : () => adapter.listWrappedHistoryTimers(history.timerRevision!),
    enabled: mismatchedRevision !== undefined,
    staleTime: Infinity, gcTime: 0,
  })
  const safe = !unauthorized && !dataProblem
  const { dataUpdatedAt: membersUpdatedAt } = useMembers({ enabled: false })
  const rosterRevision = adapter.getWrappedTrophyRosterRevision()
  const roster = adapter.getWrappedTrophyMembers()
  const eligibleMembers = roster ?? EMPTY_ROSTER
  const awardTimers = !completedOnly && recapTimers && wrappedTimerSignature(recapTimers.timers, week.end)
  const ledgerKey = useMemo(() => ['wrapped-lifetime', history.wrappedAwardsRevision], [history.wrappedAwardsRevision])
  const { data: awardHistory, error: ledgerError, isPlaceholderData: olderAwardHistory } = useQuery({
    queryKey: ledgerKey, queryFn: () => adapter.getWrappedAwardHistory(),
    enabled: !unauthorized && history.wrappedAwardsRevision !== undefined,
    staleTime: Infinity, placeholderData: keepPreviousData, retry: false,
  })
  const membershipRevision = olderAwardHistory ? undefined : awardHistory?.membershipRevision
  const verifiedFor = (target: WrappedWeek) => {
    if (!safe || historyBlocked || history.historyRevision === undefined || !history.data) return false
    const targetId = wrappedWeekId(target)
    if (targetId >= FIRST_COMEBACK_MEMBERSHIP_WEEK &&
        (roster === undefined || membershipRevision === undefined || ledgerError)) return false
    if (usesCompletedWrappedSessions(targetId)) return pendingEntryStart >= target.end
    if (!ready || blocked || timerProblem || !recapTimers || !timers.confirmed || pendingStart < target.end) return false
    const current = wrappedTimerSignature(recapTimers.timers, target.end)
    if (current !== wrappedTimerSignature(timers.confirmed, target.end)) return false
    if (matchingRecapHistory) return true
    return Boolean(pinnedTimers && current === wrappedTimerSignature(pinnedTimers, target.end) &&
      ![...recapTimers.disappeared].some(([start, epoch]) => start < target.end && epoch > (history.timerEpoch ?? -1)))
  }
  const verified = verifiedFor(week)
  const recoveryWeek = useMemo(() => wrappedWeekFromId(WRAPPED_RECOVERY_WEEK_ID, zone)!, [zone])
  const overnightWeek = useMemo(() => wrappedWeekFromId(FIRST_OVERNIGHT_NIGHT_OWL_WEEK_ID, zone)!, [zone])
  const recoveryTimers = recapTimers && wrappedTimerSignature(recapTimers.timers, recoveryWeek.end)
  const recoverW51 = weekId > WRAPPED_RECOVERY_WEEK_ID && verifiedFor(recoveryWeek)
  const recoverW52 = weekId > FIRST_OVERNIGHT_NIGHT_OWL_WEEK_ID && verifiedFor(overnightWeek)
  const { data: recovered } = useQuery({
    queryKey: ['wrapped-recovery', zone, history.historyRevision, history.preferenceRevision, history.wrappedAwardsRevision, rosterRevision,
      recoveryTimers, recoverW51, recoverW52],
    queryFn: async () => {
      const w51 = recoverW51 ? await adapter.getWrappedTrophies(true, undefined, WRAPPED_RECOVERY_WEEK_ID) : undefined
      if (w51?.confirmedAwards || w51?.confirmationPending) return w51
      const w52 = recoverW52 ? await adapter.getWrappedTrophies(true, undefined, FIRST_OVERNIGHT_NIGHT_OWL_WEEK_ID) : undefined
      if (w52?.confirmedAwards || w52?.confirmationPending) return w52
      return w51 === null || w52 === null ? null : w52 ?? w51 ?? null
    },
    enabled: !adapter.readOnly && (recoverW51 || recoverW52),
    staleTime: Infinity, retry: false,
    refetchInterval: ({ state }) => !accessDenied(state.error) &&
      (state.data === null || state.data?.confirmationPending || state.status === 'error') ? 30_000 : false,
    refetchOnWindowFocus: ({ state }) => state.data === null || state.data?.confirmationPending ? 'always' : false,
  })
  useEffect(() => {
    if (!recovered?.confirmedAwards || recovered.confirmedFromRevision !== history.wrappedAwardsRevision || !safe) return
    cache.setQueryData<typeof awardHistory>(ledgerKey, (previous) => previous && { ...previous, awards: recovered.confirmedAwards! })
    void cache.invalidateQueries({ queryKey: keys.entriesAll, exact: true })
  }, [cache, history.wrappedAwardsRevision, ledgerKey, recovered, safe])
  const trophyKey = ['wrapped-trophies', zone, weekId, history.historyRevision, awardTimers, history.preferenceRevision, rosterRevision,
    completedOnly ? history.wrappedAwardsRevision : undefined]
  const weeklyKey = [...trophyKey, 'verified-weekly']
  const checkedLedgerRevision = useRef<string | undefined>(undefined)
  const { data: pendingWeekly } = useQuery<WrappedTrophySnapshot | null>({
    queryKey: weeklyKey, queryFn: skipToken, enabled: false, gcTime: 0,
  })
  const { data: remote, error: remoteError, isFetching: fetchingTrophies, refetch } = useQuery({
    queryKey: trophyKey,
    queryFn: ({ signal }) => {
      checkedLedgerRevision.current = history.wrappedAwardsRevision
      cache.setQueryData(weeklyKey, null)
      return adapter.getWrappedTrophies(true, (snapshot) => {
        if (!signal.aborted) cache.setQueryData(weeklyKey, snapshot)
      })
    },
    enabled: false, retry: false, gcTime: 0,
  })
  useEffect(() => {
    if (!verified || remote || history.historyRevision === undefined) return
    const calculate = () => { void refetch({ cancelRefetch: false }) }
    if (typeof window.requestIdleCallback === 'function') {
      const callback = window.requestIdleCallback(calculate, { timeout: 1000 })
      return () => window.cancelIdleCallback(callback)
    }
    const timeout = window.setTimeout(calculate, 0)
    return () => window.clearTimeout(timeout)
  }, [verified, remote, history.historyRevision, history.dataUpdatedAt, membersUpdatedAt, refetch])
  useEffect(() => {
    if (verified && remote && !fetchingTrophies && weekId >= FIRST_WORDS_AND_DOORZETTER_WEEK_ID &&
        history.wrappedAwardsRevision !== checkedLedgerRevision.current) void refetch({ cancelRefetch: false })
  }, [verified, remote, fetchingTrophies, weekId, history.wrappedAwardsRevision, refetch])
  useEffect(() => {
    if (!verified || !remote?.confirmationPending) return
    const retry = () => { void refetch({ cancelRefetch: false }) }
    window.addEventListener('focus', retry)
    window.addEventListener('online', retry)
    return () => {
      window.removeEventListener('focus', retry)
      window.removeEventListener('online', retry)
    }
  }, [verified, remote?.confirmationPending, refetch])
  useEffect(() => {
    const confirmedAwards = remote?.confirmedAwards
    if (confirmedAwards && remote.confirmedFromRevision === history.wrappedAwardsRevision && !unauthorized) {
      cache.setQueryData<typeof awardHistory>(ledgerKey, (previous) => previous && { ...previous, awards: confirmedAwards })
    }
  }, [cache, history.wrappedAwardsRevision, ledgerKey, remote, unauthorized])
  const ownLogin = user.login.toLowerCase()
  const canRetain = safe && (completedOnly || !timerProblem) && !accessDenied(remoteError)
  const eligible = (result: WrappedTrophySnapshot | null | undefined) =>
    verified && !remoteError && result?.weekId === weekId && result.historyRevision === history.historyRevision &&
      result.rosterRevision === rosterRevision ? result : null
  const candidate = eligible(remote)
  const scope = JSON.stringify([ownLogin, zone, weekId, rosterRevision])
  const [confirmed, setConfirmed] = useState<{ adapter: typeof adapter; scope: string; snapshot: typeof candidate }>()
  const previous = canRetain && confirmed?.adapter === adapter && confirmed.scope === scope ? confirmed.snapshot : null
  if ((!canRetain || previous !== confirmed?.snapshot) && confirmed && !candidate) setConfirmed(undefined)
  else if (candidate && candidate !== previous) setConfirmed({ adapter, scope, snapshot: candidate })
  const snapshot = candidate ?? previous
  const display = (fetchingTrophies ? eligible(pendingWeekly) : null) ?? snapshot
  const ownViewed = (!completedOnly || !view.sync) && view.viewed
  const trophies = useMemo(() => unlockedAwards(display, ownLogin, ownViewed, membershipRevision),
    [display, ownLogin, ownViewed, membershipRevision])
  const lifetime = useMemo(() => {
    if (unauthorized || accessDenied(remoteError) || accessDenied(ledgerError)) return undefined
    const confirmedTrophies = display === snapshot ? trophies : unlockedAwards(snapshot, ownLogin, ownViewed, membershipRevision)
    const recorded = awardHistory?.awards ?? {}
    const published = completedOnly && view.sync ? recorded : addWrappedAwards(recorded, weekId, [...confirmedTrophies.values()].flat())
    const counts = lifetimeTrophyCounts(published, weekId)
    return new Map([...counts].filter(([login]) => login === ownLogin || eligibleMembers.has(login)))
  }, [awardHistory, trophies, display, snapshot, ownLogin, ownViewed, view.sync, completedOnly, weekId, unauthorized, remoteError, ledgerError, eligibleMembers, membershipRevision])
  return <>
    <WrappedEntry zone={zone} workspace={workspace} entries={history.data} view={view}
      timers={recapTimers?.timers} verifiedFor={verifiedFor}
      waiting={!unauthorized && !dataProblem && (history.isPending || history.isError || paused)}
      eligibleMembers={eligibleMembers} memberships={awardHistory?.memberships} />
    {children(trophies, lifetime, weekId)}
  </>
})
