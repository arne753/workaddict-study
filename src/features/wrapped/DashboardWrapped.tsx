import { memo, useEffect, useRef } from 'react'
import type { Workspace } from '../../domain/types'
import { useSessionData } from '../auth/AuthContext'
import { useStudyTimerSnapshot, useTimerHistoryTransitionPending, type useAllEntries, type useTimers } from '../data/hooks'
import WrappedEntry from './WrappedEntry'

export default memo(function DashboardWrapped({ workspace, history, timers, ready, blocked, paused }: {
  workspace: Workspace
  history: ReturnType<typeof useAllEntries>
  timers: ReturnType<typeof useTimers>
  ready: boolean
  blocked: boolean
  paused: boolean
}) {
  const { adapter } = useSessionData()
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
  return <WrappedEntry zone={workspace.timeZone ?? 'UTC'} workspace={workspace} entries={history.data}
    timers={recapTimers?.timers} verified={verified} waiting={history.isPending && !paused} />
})
