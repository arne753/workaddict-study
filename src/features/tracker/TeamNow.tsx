import { dateKey, format } from '../../domain/zoned'
import { memo, useId, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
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
  useStopTimer,
  useTimerStopState,
  useTimers,
} from '../data/hooks'
import { useErrorText, useErrorToast } from '../data/useErrorText'
import { useDashboardPeriod, useStudyRange } from '../data/useStudyRange'
import { newId } from '../../domain/ids'
import { useNow } from './useNow'
import { useTimerDescription } from './useTimerDescription'
import { DescriptionStatus } from './DescriptionStatus'
import { TipButton } from '../../components/InfoTip'
import { ProjectBreakdownBar } from './ProjectBreakdownBar'
import { useDashboardDiagnostics } from '../settings/useDashboardDiagnostics'
import DashboardWrapped from '../wrapped/DashboardWrapped'
import { LifetimeTrophies, WrappedTrophies } from '../wrapped/WrappedTrophies'
import type { LifetimeTrophyCounts } from '../../domain/lifetimeTrophies'
import type { WrappedTrophyAward } from '../../domain/weeklyWrapped'
import { weeklyWrappedEnabled } from '../wrapped/visibility'
import { labMode } from '../data/cloud'
import { MESSAGING_APP_ORIGIN } from '../../config/messaging'
import { tokenKind } from '../auth/session'
import { messagingPreviewMode, sessionMessagingClient } from '../messaging/client'
import { MessagePreview, type MessageControls } from '../messaging/MessagePreview'
import { memberName } from '../../domain/displayName'
import { FeatureSuggestions } from '../suggestions/FeatureSuggestions'
import { useFeatureSuggestions } from '../suggestions/useFeatureSuggestions'
import { MyExams, NextExam } from './Exams'
import './teamNow.css'

export function DashboardPage() {
  const { session, user } = useSessionData()
  const access = useAccess({ enabled: false })
  const liveClient = useMemo(() => session?.mode === 'github' && (labMode || tokenKind(session.token) === 'app' &&
    window.location.origin === MESSAGING_APP_ORIGIN) ? sessionMessagingClient(session, user.login) : null, [session, user.login])
  const denied = isStorageError(access.error) && ['auth', 'forbidden', 'notFound', 'publicRepo'].includes(access.error.kind)
  if (liveClient && !denied) return <MessagePreview liveClient={liveClient} simulated={false}>
    {(messages) => <TeamNow showPageHeader messages={messages} />}
  </MessagePreview>
  if (session?.mode === 'demo' && messagingPreviewMode) {
    return <MessagePreview simulated={messagingPreviewMode === 'simulated'}>
      {(messages) => <TeamNow showPageHeader messages={messages} />}
    </MessagePreview>
  }
  return <TeamNow showPageHeader />
}

export function TeamNow({ showPageHeader = false, messages }: { showPageHeader?: boolean; messages?: MessageControls }) {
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
  const history = useAllEntries({ live: true, observeSuggestions: showPageHeader })
  const { items, unansweredCount, loaded, isError: suggestionsError, busy: suggestionsBusy } = useFeatureSuggestions(showPageHeader)
  const suggestionsHeading = useId()
  const jumpToSuggestions = () => {
    const heading = document.getElementById(suggestionsHeading)
    heading?.focus({ preventScroll: true })
    heading?.scrollIntoView({ block: 'start' })
  }
  const lastSync = useLastTimerSync()
  const now = useNow()
  const [period, setPeriod] = useDashboardPeriod()
  const { today, range } = useStudyRange(period, now, zone, history.data, timers.data)
  const examDate = dateKey(now, lookups.workspace?.timeZone ?? 'UTC')
  const schedule = adapter.exams
  const exams = useQuery({
    queryKey: ['next-exams', examDate],
    placeholderData: (previous) => previous,
    staleTime: 0,
    enabled: Boolean(showPageHeader && schedule && lookups.workspace),
    queryFn: () => schedule!.next(examDate),
  }).data
  const totals = useMemo(
    () => history.data && teamHistory(history.data, range, today),
    [history.data, range, today],
  )
  const ready = totals !== undefined && timers.hasSnapshot &&
    lookups.workspace !== undefined && lookups.membersLoaded
  useDashboardDiagnostics(adapter, showPageHeader)
  const members = useMemo(() => {
    const roster = new Map(lookups.members.map((member) => [member.login, member]))
    if (!roster.has(user.login)) roster.set(user.login, user)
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

  const teamStop = useTimerStopState(true)
  const stop = useStopTimer({
    onSynced: () => toast.info(t('timer.saved')),
    onSuccess: (entry) =>
      entry
        ? toast.info(t('team.stopped', { login: entry.login }))
        : toast.info(t('team.timerChanged')),
    onError,
  }, true)
  const discard = useDiscardOthersTimer({
    onSuccess: (cleared) => toast.info(cleared ? t('team.discarded') : t('team.timerChanged')),
    onError,
  })

  const canAct = access.can('stopOthersTimer') && !adapter.readOnly
  const tracking = rows.filter((r) => r.timer).length
  const error = timers.error ?? history.error ?? lookups.error
  const paused = timers.isPaused || history.fetchStatus === 'paused' || lookups.isPaused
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

  const renderTable = (trophies?: ReadonlyMap<string, readonly WrappedTrophyAward[]>, lifetime?: ReadonlyMap<string, LifetimeTrophyCounts>,
    trophyWeekId?: string) => (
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
              trophies={trophies?.get(row.member.login.toLowerCase())}
              lifetime={lifetime?.get(row.member.login.toLowerCase())}
              trophyWeekId={trophyWeekId}
              trophyZone={lookups.workspace?.timeZone ?? 'UTC'}
              exam={exams && <NextExam day={exams.members[row.member.login]} today={exams.today} />}
              message={messages?.member(row.member.login, memberName(row.member))}
              onStop={teamStop ? () => toast.info(t('timer.finishTeamStop')) : setStopping}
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
            const target = { login: stopping.login, timerId: stopping.id }
            stop({ id: newId(), targetLogin: target.login, timerId: target.timerId, start: stopping.start,
              end: end.toISOString(), observedVersion: adapter.getObservedTimerVersion?.(target) })
            setStopping(null)
          }}
        />
      )}
    </section>
  )
  return (
    <>
    {showPageHeader && (
      <div className="page-head dashboard-head">
        <h1>{t('nav.dashboard')}</h1>
        <div className="row dashboard-actions">
          {messages?.header}
          {schedule && exams && !adapter.readOnly && lookups.workspace &&
            <MyExams schedule={schedule} today={exams.today} workspace={lookups.workspace} />}
          {items.length > 0 && <TipButton className="btn btn-icon suggestions-jump"
            tip={unansweredCount ? t('suggestions.shortcutCount', { count: unansweredCount }) : t('suggestions.shortcut')}
            aria-controls={suggestionsHeading} onClick={jumpToSuggestions}>
            <Icon name="bulb" />
            {unansweredCount > 0 && <span className="suggestions-badge" aria-hidden="true">{unansweredCount}</span>}
          </TipButton>}
          <Link className="btn" to="/">{t('study.openTracker')}</Link>
          {rangePicker}
        </div>
      </div>
    )}
    {weeklyWrappedEnabled && showPageHeader && lookups.workspace
      ? <DashboardWrapped workspace={lookups.workspace} history={history} timers={timers} ready={ready}
          blocked={Boolean(error) || paused} paused={paused}
          historyBlocked={Boolean(history.error || lookups.error) || history.fetchStatus === 'paused' || lookups.isPaused}
          unauthorized={[access.error, timers.error, history.error, lookups.error].some((failure) =>
            isStorageError(failure) && ['auth', 'forbidden', 'notFound', 'publicRepo'].includes(failure.kind))}>
          {renderTable}</DashboardWrapped>
      : renderTable()}
    {showPageHeader && <FeatureSuggestions members={members} owner={access.owner && !access.isError}
      headingId={suggestionsHeading} items={items} loaded={loaded} isError={suggestionsError} busy={suggestionsBusy} />}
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
  trophies,
  lifetime,
  trophyWeekId,
  trophyZone,
  message,
  exam,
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
  trophies?: readonly WrappedTrophyAward[]
  lifetime?: LifetimeTrophyCounts
  trophyWeekId?: string
  trophyZone: string
  message?: ReactNode
  exam?: ReactNode
  onStop: (timer: RunningTimer) => void
  onDiscard: (timer: RunningTimer) => void
}) {
  const { t, dateTime, locale } = useI18n()
  const { member, timer } = row
  const activity = timer ?? row.latest
  return (
    <tr role="row" className="study-team-row" data-running={Boolean(timer) || undefined}>
      <th role="rowheader" scope="row" className="team-person-cell">
        <div className={`row team-person-identity${trophies ? ' team-person-with-trophies' : ''}`}>
          <span className="team-rank num"><span className="visually-hidden">{t('study.rank')} </span>#{rank}</span>
          <Avatar member={member} />
          <div className="team-person-name">
            <div className="row team-member-line">
              <span className="team-login" title={`@${member.login}`}>{memberName(member)}</span>
              {lifetime?.size ? <LifetimeTrophies counts={lifetime} name={memberName(member)} /> : null}
              {own && <span className="small muted">{t('study.you')}</span>}
              {message}
              {exam}
            </div>
            {trophies && <WrappedTrophies awards={trophies} weekId={trophyWeekId} zone={trophyZone} project={project} nameOfWinner={memberName(member)} />}
          </div>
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
        <ProjectBreakdownBar login={member.login} label={memberName(member)} durations={row.projectMs}
          total={row.periodMs} maximum={maxDuration} project={project} />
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
