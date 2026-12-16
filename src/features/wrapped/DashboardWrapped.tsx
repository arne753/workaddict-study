import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Workspace } from '../../domain/types'
import type { WrappedAward } from '../../domain/weeklyWrapped'
import { addWrappedAwards, lifetimeTrophyCounts, type LifetimeTrophyCounts } from '../../domain/lifetimeTrophies'
import { publishedStudyWeek, wrappedWeekFromId, wrappedWeekId } from '../../domain/wrappedWeek'
import { isStorageError } from '../../storage/errors'
import { useSessionData } from '../auth/AuthContext'
import { useMembers, useStudyTimerSnapshot, useTimerHistoryTransitionPending, type useAllEntries, type useTimers } from '../data/hooks'
import WrappedEntry from './WrappedEntry'
import { useWrappedReleaseClock } from './useWrappedReleaseClock'
import { useWrappedViewed } from './useWrappedViewed'

const accessDenied = (error: unknown) => isStorageError(error) && ['auth', 'forbidden', 'notFound', 'publicRepo'].includes(error.kind)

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
  const awardTimers = recapTimers?.timers.map(({ login, id, start, projectId }) => JSON.stringify([login, id, start, projectId])).sort()
  const ledgerKey = useMemo(() => ['wrapped-lifetime', history.wrappedAwardsRevision], [history.wrappedAwardsRevision])
  const { data: ledger, error: ledgerError } = useQuery({
    queryKey: ledgerKey, queryFn: () => adapter.getLifetimeWrappedAwards(),
    enabled: !unauthorized && history.wrappedAwardsRevision !== undefined,
    staleTime: Infinity, placeholderData: keepPreviousData, retry: false,
  })
  const { data: remote, error: remoteError, refetch } = useQuery({
    queryKey: ['wrapped-trophies', zone, weekId, history.historyRevision, awardTimers, history.preferenceRevision, rosterRevision],
    queryFn: () => adapter.getWrappedTrophies(true), enabled: false, retry: false, gcTime: 0,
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
    if (remote?.confirmedAwards && remote.confirmedFromRevision === history.wrappedAwardsRevision && !unauthorized) {
      cache.setQueryData(ledgerKey, remote.confirmedAwards)
    }
  }, [cache, history.wrappedAwardsRevision, ledgerKey, remote, unauthorized])
  const ownLogin = user.login.toLowerCase()
  const canRetain = safe && !accessDenied(remoteError)
  const candidate = verified && !remoteError && remote?.weekId === weekId && remote.historyRevision === history.historyRevision &&
      remote.rosterRevision === rosterRevision
    ? remote : null
  const scope = JSON.stringify([ownLogin, zone, weekId, rosterRevision])
  const [confirmed, setConfirmed] = useState<{ adapter: typeof adapter; scope: string; snapshot: typeof candidate }>()
  const previous = canRetain && confirmed?.adapter === adapter && confirmed.scope === scope ? confirmed.snapshot : null
  if ((!canRetain || previous !== confirmed?.snapshot) && confirmed && !candidate) setConfirmed(undefined)
  else if (candidate && candidate !== previous) setConfirmed({ adapter, scope, snapshot: candidate })
  const snapshot = candidate ?? previous
  const trophies = useMemo(() => {
    const viewed = new Set(snapshot?.viewed)
    if (view.viewed) viewed.add(ownLogin)
    const unlocked = new Map<string, WrappedAward[]>()
    for (const award of snapshot?.awards ?? []) {
      const login = award.winner.login.toLowerCase()
      if (!viewed.has(login)) continue
      const current = unlocked.get(login)
      if (current) current.push(award)
      else unlocked.set(login, [award])
    }
    return unlocked
  }, [snapshot, ownLogin, view.viewed])
  const lifetime = useMemo(() => {
    if (unauthorized || accessDenied(remoteError) || accessDenied(ledgerError)) return undefined
    const published = addWrappedAwards(ledger ?? {}, weekId, [...trophies.values()].flat())
    const counts = lifetimeTrophyCounts(published, weekId)
    return new Map([...counts].filter(([login]) => adapter.canShowWrappedTrophies(login)))
  }, [adapter, ledger, trophies, weekId, unauthorized, remoteError, ledgerError, rosterRevision])
  return <>
    <WrappedEntry zone={zone} workspace={workspace} entries={history.data} view={view}
      timers={recapTimers?.timers} verified={verified} waiting={history.isPending && !paused} />
    {children(trophies, lifetime)}
  </>
})
