import { format, startOfDay } from '../../domain/zoned'
import { memo, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { formatDistanceStrict } from 'date-fns'
import { Link } from 'react-router-dom'
import { Avatar, ProjectChip } from '../../components/bits'
import { Icon } from '../../components/Icon'
import { Modal, useConfirm } from '../../components/Modal'
import { TimeInput } from '../../components/TimeInput'
import { useToast } from '../../components/Toasts'
import { StudyRangePicker } from '../../components/StudyRangePicker'
import {
  buildTeamRows,
  isRunningTooLong,
  suggestedStopEnd,
  teamHistory,
  type TeamRow,
} from '../../domain/teamNow'
import {
  durationMs,
  formatClock,
  formatHM,
  formatTime,
  isValidDuration,
  localDateTime,
} from '../../domain/time'
import type { RunningTimer } from '../../domain/types'
import { useI18n } from '../../i18n'
import { isStorageError } from '../../storage'
import { useZone } from '../../timeZone'
import { useSessionData } from '../auth/AuthContext'
import {
  keys,
  useAccess,
  useAllEntries,
  useDiscardOthersTimer,
  useLastTimerSync,
  useLookups,
  useStopOthersTimer,
  useStudyTimerSnapshot,
  useTimerHistoryTransitionPending,
  useTimers,
} from '../data/hooks'
import { useErrorText, useErrorToast } from '../data/useErrorText'
import { useDashboardPeriod, useStudyRange } from '../data/useStudyRange'
import { useNow } from './useNow'
import { useTimerDescription } from './useTimerDescription'
import { DescriptionStatus } from './DescriptionStatus'
import { TipButton } from '../../components/InfoTip'
import { ProjectBreakdownBar } from './ProjectBreakdownBar'
import WrappedEntry from '../wrapped/WrappedEntry'
import { useDashboardDiagnostics } from '../settings/useDashboardDiagnostics'
import './teamNow.css'

export function DashboardPage() {
  return <TeamNow showPageHeader />
}

export function TeamNow({ showPageHeader = false }: { showPageHeader?: boolean }) {
  const { t, dateTime } = useI18n()
  const zone = useZone()
  const { user, adapter } = useSessionData()
  const access = useAccess()
  const toast = useToast()
  const onError = useErrorToast()
  const errorText = useErrorText()
  const queryClient = useQueryClient()
  const confirm = useConfirm()
  const lookups = useLookups()
  const [stopping, setStopping] = useState<RunningTimer | null>(null)
  const timers = useTimers()
  const history = useAllEntries({ live: true })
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
    if (!showPageHeader || fetchingHistory || historyFailed || historyFetchStatus === 'paused' || pendingRecapTimerChange ||
        attemptedRecapRefresh.current === mismatchedRevision) return
    attemptedRecapRefresh.current = mismatchedRevision
    void refreshHistory({ cancelRefetch: false })
  }, [mismatchedRevision, showPageHeader, fetchingHistory, historyFailed, historyFetchStatus, pendingRecapTimerChange, refreshHistory])
  const lastSync = useLastTimerSync()
  const now = useNow()
  const [period, setPeriod] = useDashboardPeriod()
  const { today, range } = useStudyRange(period, now, zone, history.data, timers.data)
  const recapZone = lookups.workspace?.timeZone ?? 'UTC'
  const recapToday = recapZone === zone ? today : startOfDay(now, recapZone)
  const totals = useMemo(
    () => history.data && teamHistory(history.data, range, today),
    [history.data, range, today],
  )
  const ready = totals !== undefined && timers.hasSnapshot &&
    lookups.workspace !== undefined && lookups.membersLoaded
  useDashboardDiagnostics(adapter, showPageHeader)
  const members = useMemo(() => {
    const roster = new Map(lookups.members.map((member) => [member.login, member]))
    roster.set(user.login, user)
    return [...roster.values()]
  }, [lookups.members, user])
  const rows = useMemo(
    () => ready && totals ? buildTeamRows({
        members,
        timers: timers.data ?? [],
        now: new Date(now),
        history: totals,
      }) : [],
    [ready, members, timers.data, totals, now],
  )
  const maxDuration = Math.max(1, rows[0]?.periodMs ?? 0)
  const rangePicker = <StudyRangePicker range={range} today={today} zone={zone} value={period} onChange={setPeriod}
    datesPending={lookups.workspace === undefined || (period.preset === 'allTime' && !ready)} />

  const stop = useStopOthersTimer({
    onSuccess: (entry) =>
      entry
        ? toast.info(t('team.stopped', { login: entry.login }))
        : toast.info(t('team.timerChanged')),
    onError,
  })
  const discard = useDiscardOthersTimer({
    onSuccess: (cleared) => toast.info(cleared ? t('team.discarded') : t('team.timerChanged')),
    onError,
  })

  const canAct = access.can('stopOthersTimer') && !adapter.readOnly
  const tracking = rows.filter((r) => r.timer).length
  const error = timers.error ?? history.error ?? lookups.error
  const paused = timers.isPaused || history.fetchStatus === 'paused' || lookups.isPaused
  const recapDataProblem = showPageHeader && adapter.dataProblems().some(({ path }) =>
    path === 'workspace.json' || path.startsWith('entries/') || path.startsWith('timers/'))
  const confirmedRecapTimers = recapTimers && timers.confirmed?.length === recapTimers.timers.length &&
    recapTimers.timers.every((observed) => timers.confirmed?.some((timer) => timer.login === observed.login &&
      timer.id === observed.id && timer.start === observed.start && timer.projectId === observed.projectId))
  const verifiedRecap = ready && !error && !paused && !pendingRecapTimerChange && !recapDataProblem &&
    Boolean(confirmedRecapTimers && matchingRecapHistory)
  const syncIssue = paused || isStorageError(error, 'offline') ? t('study.offline') : error ? errorText(error) : null
  const live = ready && lastSync !== undefined && !syncIssue
  const retry = () => {
    for (const queryKey of [keys.timers, keys.entriesAll, keys.workspace, keys.members]) {
      void queryClient.refetchQueries({ queryKey, exact: true, type: 'active', predicate: (query) => query.state.status === 'error' },
        { cancelRefetch: false })
    }
  }

  const onDiscard = async (timer: RunningTimer) => {
    const ok = await confirm({
      message: t('team.discardConfirm', { login: timer.login }),
      confirmLabel: t('timer.discard'),
      danger: true,
    })
    if (ok) discard.mutate({ login: timer.login, timerId: timer.id })
  }

  return (
    <>
    {showPageHeader && (
      <div className="page-head dashboard-head">
        <div>
          <h1>{t('nav.dashboard')}</h1>
          <p className="muted small study-page-subtitle">{t('study.dashboardSubtitle')}</p>
        </div>
        <div className="row dashboard-actions">
          <Link className="btn" to="/">{t('study.openTracker')}</Link>
          {rangePicker}
        </div>
      </div>
    )}
    {showPageHeader && lookups.workspace && <WrappedEntry today={recapToday.getTime()} zone={recapZone} workspace={lookups.workspace}
      entries={history.data} timers={recapTimers?.timers} verified={verifiedRecap} waiting={history.isPending && !paused} />}
    <section className="card team-now" aria-labelledby="team-now-title">
      <div className="team-head" data-tour="team-now">
        <h2 id="team-now-title">{t('team.title')}</h2>
        <span className="small muted team-tracking">{ready ? t('team.tracking', { count: tracking }) : null}</span>
        <span
          className="team-sync small muted"
          role="status"
          data-live={live || undefined}
          title={
            lastSync === undefined ? undefined : t('study.lastSync', { time: dateTime(lastSync) })
          }
        >
          {t(syncIssue ? 'study.syncError' : live ? 'study.syncLive' : 'study.syncing')}
        </span>
        {!showPageHeader && rangePicker}
      </div>
      {syncIssue && <div className="team-loading muted small">
        <p role="status">{syncIssue}</p>
        {error && !paused && <button className="btn" type="button" onClick={retry}>{t('common.retry')}</button>}
      </div>}
      <table className="team-table" role="table" aria-labelledby="team-now-title" aria-busy={!ready && !syncIssue}>
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">
              {t('study.member')}
            </th>
            <th role="columnheader" scope="col">
              {t('study.activity')}
            </th>
            <th role="columnheader" scope="col">
              {t('study.timerStatus')}
            </th>
            <th role="columnheader" scope="col">
              {t('study.periodStudy')}
            </th>
            {canAct && (
              <th role="columnheader" scope="col" className="team-action-col">
                {t('study.actions')}
              </th>
            )}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {!ready && <tr role="row" className="team-placeholder"><td role="cell" colSpan={canAct ? 5 : 4}>
            <div className="team-loading muted small">{t(syncIssue ? 'study.loadStandingsError' : 'study.loadingStandings')}</div>
          </td></tr>}
          {rows.map((row, index) => (
            <TeamNowRow
              key={row.member.login}
              row={row}
              rank={index + 1}
              now={now}
              maxDuration={maxDuration}
              own={row.member.login === user.login}
              canEditOwn={!adapter.readOnly}
              showActions={canAct}
              project={lookups.project}
              onStop={setStopping}
              onDiscard={(timer) => void onDiscard(timer)}
            />
          ))}
        </tbody>
        {ready && <tfoot role="rowgroup">
          <tr role="row">
            <td role="cell" colSpan={canAct ? 5 : 4}>
              <span className="small muted">
                {t('study.teamPeriodTotal', {
                  time: formatHM(rows.reduce((total, row) => total + row.periodMs, 0)),
                })}
              </span>
            </td>
          </tr>
        </tfoot>}
      </table>
      {stopping && (
        <StopOthersTimerDialog
          timer={stopping}
          onClose={() => setStopping(null)}
          onSubmit={(end) => {
            stop.mutate({ target: { login: stopping.login, timerId: stopping.id }, end })
            setStopping(null)
          }}
        />
      )}
    </section>
    </>
  )
}

function TeamNowRow({
  row,
  rank,
  now,
  maxDuration,
  own,
  canEditOwn,
  showActions,
  project,
  onStop,
  onDiscard,
}: {
  row: TeamRow
  rank: number
  now: number
  maxDuration: number
  own: boolean
  canEditOwn: boolean
  showActions: boolean
  project: (id: string | null) => Parameters<typeof ProjectChip>[0]['project']
  onStop: (timer: RunningTimer) => void
  onDiscard: (timer: RunningTimer) => void
}) {
  const { t, dateTime, locale } = useI18n()
  const { member, timer } = row
  const activity = timer ?? row.latest
  return (
    <tr role="row" className="study-team-row" data-running={Boolean(timer) || undefined}>
      <th role="rowheader" scope="row" className="team-person-cell">
        <div className="row">
          <span className="team-rank num"><span className="visually-hidden">{t('study.rank')} </span>#{rank}</span>
          <Avatar member={member} />
          <span className="team-login">{member.login}</span>
          {own && <span className="small muted">{t('study.you')}</span>}
        </div>
      </th>
      <TeamActivity activity={activity} project={project(activity?.projectId ?? null)} editTimer={own && canEditOwn && timer?.id !== 'pending' ? timer : null} />
      <td role="cell" className="team-timing-cell">
        {timer ? (
          <span
            className="team-running"
            aria-label={`${t('study.running')} ${formatClock(row.elapsedMs)}`}
          >
            {formatClock(row.elapsedMs)}
          </span>
        ) : row.lastEnd && Date.parse(row.lastEnd) <= now ? (
          <span className="small muted" title={dateTime(row.lastEnd)}>
            {t('study.lastActive', {
              time: formatDistanceStrict(new Date(row.lastEnd), new Date(now), { locale }),
            })}
          </span>
        ) : (
          <span className="small muted">{t('study.idle')}</span>
        )}
        {row.tooLong && <div className="small muted">{t('team.tooLong')}</div>}
      </td>
      <td role="cell" className="team-today-cell">
        <span aria-label={t('study.periodDuration', { time: formatHM(row.periodMs) })}>
          {formatHM(row.periodMs)}
        </span>
        <ProjectBreakdownBar login={member.login} durations={row.projectMs} total={row.periodMs} maximum={maxDuration} project={project} />
      </td>
      {showActions && (
        <td role="cell" className="team-action-cell">
          {!own && timer && (
            <div className="row">
              <TipButton
                className="btn btn-icon"
                tip={t('team.stop', { login: member.login })}
                onClick={() => onStop(timer)}
              >
                <Icon name="stop" size={16} filled />
              </TipButton>
              <TipButton
                className="btn btn-icon"
                tip={t('team.discard', { login: member.login })}
                onClick={() => onDiscard(timer)}
              >
                <Icon name="trash" size={16} />
              </TipButton>
            </div>
          )}
        </td>
      )}
    </tr>
  )
}

const TeamActivity = memo(function TeamActivity({ activity, project, editTimer }: {
  activity: TeamRow['latest'] | RunningTimer
  project: Parameters<typeof ProjectChip>[0]['project']
  editTimer: RunningTimer | null
}) {
  const { t } = useI18n()
  return (
    <td role="cell" className="team-activity-cell">
      {activity ? (
        <div className="team-activity">
          <ProjectChip project={project} />
          {editTimer ? <LiveDescription key={editTimer.id} timer={editTimer} /> :
            <span className="team-activity-description">{activity.description || t('common.noDescription')}</span>}
        </div>
      ) : <span className="small muted">{t('study.noActivity')}</span>}
    </td>
  )
})

function LiveDescription({ timer }: { timer: RunningTimer }) {
  const { t } = useI18n()
  const [editing, setEditing] = useState(false)
  const description = useTimerDescription(timer)
  if (!editing && !description.saving && !description.error)
    return (
      <div className="row team-description-view">
        <span className="team-activity-description">
          {timer.description || t('common.noDescription')}
        </span>
        <TipButton
          className="btn btn-icon btn-sm"
          tip={t('study.editDescription')}
          onClick={() => setEditing(true)}
        >
          <Icon name="edit" size={14} />
        </TipButton>
      </div>
    )
  return (
    <div className="row wrap team-description-edit">
      <input
        {...description.input}
        className="input"
        autoFocus
        onFocus={(event) => event.target.select()}
        aria-label={t('study.editDescription')}
        onBlur={() => {
          description.input.onBlur()
          setEditing(false)
        }}
        onKeyDown={(event) => {
          description.input.onKeyDown(event)
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) setEditing(false)
        }}
      />
      <DescriptionStatus saving={description.saving} error={description.error} />
    </div>
  )
}

type StopError = 'invalidEnd' | 'beforeStart' | 'inFuture' | 'tooLongEntry'

function StopOthersTimerDialog({
  timer,
  onClose,
  onSubmit,
}: {
  timer: RunningTimer
  onClose: () => void
  onSubmit: (end: Date) => void
}) {
  const { t, timeFormat, dateTime } = useI18n()
  const [opened] = useState(() => new Date())
  const now = useNow()
  const initial = suggestedStopEnd(timer.start, opened)
  const [date, setDate] = useState(format(initial, 'yyyy-MM-dd'))
  const [endTime, setEndTime] = useState(formatTime(initial, timeFormat))
  const [showErrors, setShowErrors] = useState(false)
  const start = new Date(timer.start)
  const tooLong = isRunningTooLong(start, opened)

  const end = localDateTime(date, endTime)
  const error: StopError | null = !end
    ? 'invalidEnd'
    : end.getTime() <= start.getTime()
      ? 'beforeStart'
      : end.getTime() > now
        ? 'inFuture'
        : !isValidDuration(durationMs(start, end))
          ? 'tooLongEntry'
          : null

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (error || !end) {
      setShowErrors(true)
      return
    }
    onSubmit(end)
  }

  return (
    <Modal title={t('team.stopTitle', { login: timer.login })} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <p className="small muted" style={{ margin: 0 }}>
          {timer.description || t('common.noDescription')} ·{' '}
          {t('timer.runningSince', { time: dateTime(start) })}
        </p>
        {tooLong && (
          <div className="banner banner-warning">
            {t('team.tooLongWarning', { elapsed: formatHM(durationMs(start, opened)) })}
          </div>
        )}
        <div className="manual-grid">
          <label className="field field-date">
            <span>{t('manual.date')}</span>
            <input
              className="input"
              type="date"
              required
              value={date}
              aria-invalid={showErrors && error !== null}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <label className="field">
            <span>{t('manual.end')}</span>
            <TimeInput
              required
              value={endTime}
              aria-invalid={showErrors && error !== null}
              onChange={(e) => setEndTime(e.target.value)}
            />
          </label>
        </div>
        {showErrors && error ? (
          <span className="form-error" role="alert">
            {t(`team.errors.${error}`)}
          </span>
        ) : (
          end &&
          !error && (
            <span className="small muted">
              {t('manual.preview', { duration: formatHM(durationMs(start, end)) })}
            </span>
          )
        )}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="btn btn-danger">{t('timer.stop')}</button>
        </div>
      </form>
    </Modal>
  )
}
