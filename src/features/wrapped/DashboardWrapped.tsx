import { memo, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Workspace } from '../../domain/types'
import type { WrappedAward } from '../../domain/weeklyWrapped'
import { publishedStudyWeek, wrappedWeekFromId, wrappedWeekId } from '../../domain/wrappedWeek'
import { useSessionData } from '../auth/AuthContext'
import { useMembers, useStudyTimerSnapshot, useTimerHistoryTransitionPending, type useAllEntries, type useTimers } from '../data/hooks'
import WrappedEntry from './WrappedEntry'
import { useWrappedReleaseClock } from './useWrappedReleaseClock'
import { useWrappedViewed } from './useWrappedViewed'

export default memo(function DashboardWrapped({ workspace, history, timers, ready, blocked, paused, children }: {
  workspace: Workspace
  history: ReturnType<typeof useAllEntries>
  timers: ReturnType<typeof useTimers>
  ready: boolean
  blocked: boolean
  paused: boolean
  children: (trophies?: ReadonlyMap<string, readonly WrappedAward[]>) => ReactNode
}) {
  const { adapter, user } = useSessionData()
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
  const verified = ready && !blocked && !pendingRecapTimerChange && !dataProblem && Boolean(confirmedRecapTimers && matchingRecapHistory)
  const { dataUpdatedAt: membersUpdatedAt } = useMembers({ enabled: false })
  const rosterRevision = adapter.getWrappedTrophyRosterRevision()
  const { data: remote, isError: remoteFailed, refetch } = useQuery({
    queryKey: ['wrapped-trophies', weekId, history.historyRevision, recapTimers?.timerEpoch, rosterRevision],
    queryFn: () => adapter.getWrappedTrophies(), enabled: false, retry: false, gcTime: 0,
  })
  useEffect(() => {
    if (!verified || history.historyRevision === undefined) return
    const calculate = () => { void refetch({ cancelRefetch: false }) }
    if (typeof window.requestIdleCallback === 'function') {
      const callback = window.requestIdleCallback(calculate, { timeout: 1000 })
      return () => window.cancelIdleCallback(callback)
    }
    const timeout = window.setTimeout(calculate, 0)
    return () => window.clearTimeout(timeout)
  }, [verified, rosterRevision, membersUpdatedAt, weekId, history.historyRevision, history.dataUpdatedAt, recapTimers, refetch])
  const ownLogin = user.login.toLowerCase()
  const snapshot = verified && !remoteFailed && remote?.weekId === weekId && remote.historyRevision === history.historyRevision &&
      remote.rosterRevision === rosterRevision
    ? remote : null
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
  return <>
    <WrappedEntry zone={zone} workspace={workspace} entries={history.data} view={view}
      timers={recapTimers?.timers} verified={verified} waiting={history.isPending && !paused} />
    {children(trophies)}
  </>
})
