import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { keepPreviousData, skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Workspace } from '../../domain/types'
import type { WrappedAward } from '../../domain/weeklyWrapped'
import { addWrappedAwards, lifetimeTrophyCounts, type LifetimeTrophyCounts } from '../../domain/lifetimeTrophies'
import { FIRST_COMEBACK_MEMBERSHIP_WEEK } from '../../domain/comeback'
import { FIRST_WORDS_AND_DOORZETTER_WEEK_ID } from '../../domain/wrappedAwardIds'
import { publishedStudyWeek, wrappedWeekFromId, wrappedWeekId } from '../../domain/wrappedWeek'
import { isStorageError } from '../../storage/errors'
import type { WrappedTrophySnapshot } from '../../storage/types'
import { useSessionData } from '../auth/AuthContext'
import { useMembers, useStudyTimerSnapshot, useTimerHistoryTransitionPending, type useAllEntries, type useTimers } from '../data/hooks'
import WrappedEntry from './WrappedEntry'
import { useWrappedReleaseClock } from './useWrappedReleaseClock'
import { useWrappedViewed } from './useWrappedViewed'

const accessDenied = (error: unknown) => isStorageError(error) && ['auth', 'forbidden', 'notFound', 'publicRepo'].includes(error.kind)
const EMPTY_ROSTER: ReadonlySet<string> = new Set()

function unlockedAwards(snapshot: WrappedTrophySnapshot | null, ownLogin: string, ownViewed: boolean, membershipRevision: string | undefined) {
  const unlocked = new Map<string, WrappedAward[]>()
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

export default memo(function DashboardWrapped({ workspace, history, timers, ready, blocked, unauthorized, paused, children }: {
  workspace: Workspace
  history: ReturnType<typeof useAllEntries>
  timers: ReturnType<typeof useTimers>
  ready: boolean
  blocked: boolean
  unauthorized: boolean
  paused: boolean
  children: (trophies?: ReadonlyMap<string, readonly WrappedAward[]>, lifetime?: ReadonlyMap<string, LifetimeTrophyCounts>) => ReactNode
}) {
  const { adapter, user } = useSessionData()
  const cache = useQueryClient()
  const zone = workspace.timeZone ?? 'UTC'
  const now = useWrappedReleaseClock(zone)
  const weekId = useMemo(() => wrappedWeekId(publishedStudyWeek(now, zone)), [now, zone])
  const week = useMemo(() => wrappedWeekFromId(weekId, zone)!, [weekId, zone])
  const view = useWrappedViewed(week)
  const recapTimers = useStudyTimerSnapshot()
  const pendingRecapTimerChange = useTimerHistoryTransitionPending()
  const attemptedRecapRefresh = useRef<number | undefined>(undefined)
  const matchingRecapHistory = recapTimers && recapTimers.timerRevision === history.timerRevision && recapTimers.timerEpoch === history.timerEpoch
  const mismatchedRevision = recapTimers && history.timerRevision !== undefined && !matchingRecapHistory ? recapTimers.timerEpoch : undefined
  const { refetch: refreshHistory, isFetching: fetchingHistory, isError: historyFailed, fetchStatus: historyFetchStatus } = history
  useEffect(() => {
    if (mismatchedRevision === undefined) {
      attemptedRecapRefresh.current = undefined
      return
    }
    if (fetchingHistory || historyFailed || historyFetchStatus === 'paused' || pendingRecapTimerChange ||
        attemptedRecapRefresh.current === mismatchedRevision) return
    attemptedRecapRefresh.current = mismatchedRevision
    void refreshHistory({ cancelRefetch: false })
  }, [mismatchedRevision, fetchingHistory, historyFailed, historyFetchStatus, pendingRecapTimerChange, refreshHistory])
  const dataProblem = adapter.dataProblems().some(({ path }) =>
    path === 'workspace.json' || path.startsWith('entries/') || path.startsWith('timers/'))
  const confirmedRecapTimers = recapTimers && timers.confirmed?.length === recapTimers.timers.length &&
    recapTimers.timers.every((observed) => timers.confirmed?.some((timer) => timer.login === observed.login &&
      timer.id === observed.id && timer.start === observed.start && timer.projectId === observed.projectId))
  const safe = !unauthorized && !dataProblem
  const verified = ready && !blocked && safe && !pendingRecapTimerChange && Boolean(confirmedRecapTimers && matchingRecapHistory)
  const { dataUpdatedAt: membersUpdatedAt } = useMembers({ enabled: false })
  const rosterRevision = adapter.getWrappedTrophyRosterRevision()
  const eligibleMembers = adapter.getWrappedTrophyMembers() ?? EMPTY_ROSTER
  const awardTimers = recapTimers?.timers.map(({ login, id, start, projectId }) => JSON.stringify([login, id, start, projectId])).sort()
  const ledgerKey = useMemo(() => ['wrapped-lifetime', history.wrappedAwardsRevision], [history.wrappedAwardsRevision])
  const { data: awardHistory, error: ledgerError, isPlaceholderData: olderAwardHistory } = useQuery({
    queryKey: ledgerKey, queryFn: () => adapter.getWrappedAwardHistory(),
    enabled: !unauthorized && history.wrappedAwardsRevision !== undefined,
    staleTime: Infinity, placeholderData: keepPreviousData, retry: false,
  })
  const trophyKey = ['wrapped-trophies', zone, weekId, history.historyRevision, awardTimers, history.preferenceRevision, rosterRevision]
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
  const canRetain = safe && !accessDenied(remoteError)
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
  const membershipRevision = olderAwardHistory ? undefined : awardHistory?.membershipRevision
  const trophies = useMemo(() => unlockedAwards(display, ownLogin, view.viewed, membershipRevision),
    [display, ownLogin, view.viewed, membershipRevision])
  const lifetime = useMemo(() => {
    if (unauthorized || accessDenied(remoteError) || accessDenied(ledgerError)) return undefined
    const confirmedTrophies = display === snapshot ? trophies : unlockedAwards(snapshot, ownLogin, view.viewed, membershipRevision)
    const published = addWrappedAwards(awardHistory?.awards ?? {}, weekId, [...confirmedTrophies.values()].flat())
    const counts = lifetimeTrophyCounts(published, weekId)
    return new Map([...counts].filter(([login]) => login === ownLogin || eligibleMembers.has(login)))
  }, [awardHistory, trophies, display, snapshot, ownLogin, view.viewed, weekId, unauthorized, remoteError, ledgerError, eligibleMembers, membershipRevision])
  return <>
    <WrappedEntry zone={zone} workspace={workspace} entries={history.data} view={view}
      timers={recapTimers?.timers} verified={verified} waiting={history.isPending && !paused}
      eligibleMembers={eligibleMembers} memberships={olderAwardHistory ? undefined : awardHistory?.memberships} />
    {children(trophies, lifetime)}
  </>
})
