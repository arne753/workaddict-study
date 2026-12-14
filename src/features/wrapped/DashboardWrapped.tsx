import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Member, Workspace } from '../../domain/types'
import type { WrappedAward } from '../../domain/weeklyWrapped'
import { publishedStudyWeek, wrappedWeekFromId, wrappedWeekId } from '../../domain/wrappedWeek'
import { useSessionData } from '../auth/AuthContext'
import { useStudyTimerSnapshot, useTimerHistoryTransitionPending, type useAllEntries, type useTimers } from '../data/hooks'
import WrappedEntry from './WrappedEntry'
import { useWrappedReleaseClock } from './useWrappedReleaseClock'
import { useWrappedViewed } from './useWrappedViewed'

const noAwards: readonly WrappedAward[] = []

export default memo(function DashboardWrapped({ workspace, history, timers, ready, blocked, paused, members, children }: {
  workspace: Workspace
  history: ReturnType<typeof useAllEntries>
  timers: ReturnType<typeof useTimers>
  ready: boolean
  blocked: boolean
  paused: boolean
  members: readonly Member[]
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
  const input = useMemo(() => verified && history.data && recapTimers ? { entries: history.data, timers: recapTimers.timers, week, zone, verified } : null,
    [verified, history.data, recapTimers, week, zone])
  const [computed, setComputed] = useState<{ input: typeof input; awards: readonly WrappedAward[] }>()
  useEffect(() => {
    if (!input) return
    let active = true
    const calculate = () => {
      void import('../../domain/weeklyWrapped').then(({ weeklyWrappedAwards }) => {
        if (active) setComputed({ input, awards: weeklyWrappedAwards({ ...input, now: Date.now() }) })
      }, () => {})
    }
    if (typeof window.requestIdleCallback === 'function') {
      const callback = window.requestIdleCallback(calculate, { timeout: 1000 })
      return () => { active = false; window.cancelIdleCallback(callback) }
    }
    const timeout = window.setTimeout(calculate, 0)
    return () => { active = false; window.clearTimeout(timeout) }
  }, [input])
  const awards = computed?.input === input ? computed.awards : noAwards
  const ownLogin = user.login.toLowerCase()
  const winners = useMemo(() => {
    const roster = new Set(members.map(({ login }) => login.toLowerCase()))
    return [...new Set(awards.map(({ winner }) => winner.login.toLowerCase()))]
      .filter((login) => login !== ownLogin && roster.has(login)).sort()
  }, [awards, members, ownLogin])
  const { data: remote, isError: remoteFailed, refetch } = useQuery({
    queryKey: ['wrapped-trophy-views', weekId, winners],
    queryFn: () => adapter.getWrappedTrophyViews(winners), enabled: false, retry: false,
  })
  useEffect(() => {
    if (view.sync && winners.length) void refetch({ cancelRefetch: false })
  }, [view.sync, winners, weekId, history.dataUpdatedAt, refetch])
  const trophies = useMemo(() => {
    const viewed = new Set(!remoteFailed && remote?.weekId === weekId ? remote.viewed : [])
    if (view.viewed) viewed.add(ownLogin)
    const unlocked = new Map<string, WrappedAward[]>()
    for (const award of awards) {
      const login = award.winner.login.toLowerCase()
      if (!viewed.has(login)) continue
      const current = unlocked.get(login)
      if (current) current.push(award)
      else unlocked.set(login, [award])
    }
    return unlocked
  }, [awards, ownLogin, remote, remoteFailed, view.viewed, weekId])
  return <>
    <WrappedEntry zone={zone} workspace={workspace} entries={history.data} view={view}
      timers={recapTimers?.timers} verified={verified} waiting={history.isPending && !paused} />
    {children(trophies)}
  </>
})
