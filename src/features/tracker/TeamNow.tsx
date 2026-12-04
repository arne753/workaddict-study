import { dateKey, format } from '../../domain/zoned'
import { useMemo, useState, type FormEvent } from 'react'
import { formatDistanceStrict } from 'date-fns'
import { rangeFromDateKeys } from '../../domain/intervals'
import { Avatar, ProjectChip } from '../../components/bits'
import { Icon } from '../../components/Icon'
import { Modal, useConfirm } from '../../components/Modal'
import { TimeInput } from '../../components/TimeInput'
import { useToast } from '../../components/Toasts'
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
import { useZone } from '../../timeZone'
import { useSessionData } from '../auth/AuthContext'
import {
  useAccess,
  useAllEntries,
  useDiscardOthersTimer,
  useLastTimerSync,
  useLookups,
  useStopOthersTimer,
  useTimers,
} from '../data/hooks'
import { StudyGroupFilter } from '../workgroups/StudyGroupFilter'
import { useErrorToast } from '../data/useErrorText'
import { usePref } from '../../prefs'
import { useNow } from './useNow'
import { TipButton } from '../../components/InfoTip'
import { HelpButton } from '../help/Term'

export function TeamNow() {
  const { t, dateTime } = useI18n()
  const zone = useZone()
  const { user, adapter } = useSessionData()
  const access = useAccess()
  const toast = useToast()
  const onError = useErrorToast()
  const confirm = useConfirm()
  const lookups = useLookups()
  const [stopping, setStopping] = useState<RunningTimer | null>(null)
  const [hidden, setHidden] = usePref('teamNowHidden')
  const [hideSelf, setHideSelf] = usePref('teamNowHideSelf')
  const [selected, setSelected] = useState('')
  const [group, setGroup] = useState('')
  const [sort, setSort] = useState('activity')
  const [dates, setDates] = useState<{ from: string; to: string }>()
  const timers = useTimers()
  const history = useAllEntries({ enabled: hidden !== 'yes', live: true })
  const lastSync = useLastTimerSync()
  const [openedAt] = useState(Date.now)
  const now = useNow(hidden !== 'yes') || openedAt
  const today = dateKey(now, zone)
  const from = dates?.from ?? today
  const to = dates?.to ?? today
  const range = useMemo(() => rangeFromDateKeys(from, to, zone), [from, to, zone])
  const dailyRange = useMemo(() => rangeFromDateKeys(today, today, zone)!, [today, zone])
  const totals = useMemo(() => teamHistory(history.data ?? [], dailyRange.from.getTime(), dailyRange.to.getTime() + 1, range ?? undefined), [history.data, dailyRange, range])
  const groups = lookups.workspace?.study?.groups ?? []
  const groupMembers = groups.find((item) => item.id === group)?.members
  const members = useMemo(() => {
    const roster = new Map(lookups.members.map((member) => [member.login, member]))
    roster.set(user.login, user)
    for (const timer of timers.data ?? []) {
      if (!roster.has(timer.login)) roster.set(timer.login, { login: timer.login, avatarUrl: null })
    }
    return [...roster.values()].sort((first, second) => first.login.localeCompare(second.login))
  }, [lookups.members, timers.data, user])
  const rows = useMemo(
    () =>
      buildTeamRows({
        members,
        timers: timers.data ?? [],
        entries: [],
        me: hideSelf === 'yes' ? user.login : undefined,
        now: new Date(now),
        history: totals,
      }),
    [members, timers.data, totals, hideSelf, user.login, now],
  )
  const visible = rows.filter(({ member }) =>
    (!selected || member.login === selected) && (!groupMembers || groupMembers.includes(member.login)),
  )
  if (sort === 'member') visible.sort((first, second) => first.member.login.localeCompare(second.member.login))
  if (sort === 'total') visible.sort((first, second) => second.periodMs - first.periodMs)
  const maxDuration = Math.max(1, ...visible.map((row) => row.periodMs))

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

  const onDiscard = async (timer: RunningTimer) => {
    const ok = await confirm({
      message: t('team.discardConfirm', { login: timer.login }),
      confirmLabel: t('timer.discard'),
      danger: true,
    })
    if (ok) discard.mutate({ login: timer.login, timerId: timer.id })
  }

  return (
    <section
      className={`card team-now${hidden === 'yes' ? ' is-collapsed' : ''}`}
      aria-labelledby="team-now-title"
    >
      <div className="card-head" data-tour="team-now">
        <h2 id="team-now-title">{t('team.title')}</h2>
        <HelpButton topic="team-now" />
        <span className="small muted">{t('team.tracking', { count: tracking })}</span>
        <button
          type="button"
          className="link-btn small team-now-toggle"
          aria-label={t(hidden === 'yes' ? 'team.showLabel' : 'team.hideLabel')}
          aria-expanded={hidden !== 'yes'}
          onClick={() => setHidden(hidden === 'yes' ? 'no' : 'yes')}
        >
          {t(hidden === 'yes' ? 'team.show' : 'team.hide')}
        </button>
      </div>
      {hidden !== 'yes' && (
        <>
          <div className="row wrap study-filters">
            <label className="field">
              <span>{t('study.member')}</span>
              <select className="input" value={selected} onChange={(event) => setSelected(event.target.value)}>
                <option value="">{t('study.allMembers')}</option>
                {members.map((member) => <option key={member.login}>{member.login}</option>)}
              </select>
            </label>
            <StudyGroupFilter groups={groups} value={group} onChange={setGroup} />
            <label className="field">
              <span>{t('stats.from')}</span>
              <input className="input" type="date" value={from} max={to} onChange={(event) => setDates({ from: event.target.value, to })} />
            </label>
            <label className="field">
              <span>{t('stats.to')}</span>
              <input className="input" type="date" value={to} min={from} onChange={(event) => setDates({ from, to: event.target.value })} />
            </label>
            <label className="field">
              <span>{t('study.sort')}</span>
              <select className="input" value={sort} onChange={(event) => setSort(event.target.value)}>
                <option value="activity">{t('study.activity')}</option>
                <option value="member">{t('study.member')}</option>
                <option value="total">{t('stats.total')}</option>
              </select>
            </label>
            <label className="row small">
              <input type="checkbox" checked={hideSelf === 'yes'} onChange={(event) => setHideSelf(event.target.checked ? 'yes' : 'no')} />
              {t('study.hideSelf')}
            </label>
          </div>
          {!range && <p role="alert" className="small muted">{t('study.invalidDates')}</p>}
          <p className="small muted study-sync" role="status">
            {t(timers.isError || history.isError ? 'study.syncError' : !lastSync || history.isPending ? 'study.syncing' : 'study.syncLive')}
            {lastSync !== undefined && <> · {t('study.lastSync', { time: dateTime(lastSync) })}</>}
          </p>
          {visible.length === 0 && <p className="team-note small muted">{t('study.noMembers')}</p>}
          {visible.map((row) => (
            <TeamNowRow
              key={row.member.login}
              row={row}
              now={now}
              maxDuration={maxDuration}
              canAct={canAct && row.member.login !== user.login}
              onStop={setStopping}
              onDiscard={(timer) => void onDiscard(timer)}
            />
          ))}
          <p className="small faint team-note">{t('team.note')}</p>
        </>
      )}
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
  )
}

function TeamNowRow({
  row,
  now,
  maxDuration,
  canAct,
  onStop,
  onDiscard,
}: {
  row: TeamRow
  now: number
  maxDuration: number
  canAct: boolean
  onStop: (timer: RunningTimer) => void
  onDiscard: (timer: RunningTimer) => void
}) {
  const { t, dateTime, locale } = useI18n()
  const { project, tag } = useLookups()
  const { member, timer } = row
  const activity = timer ?? row.latest
  const tags = activity ? activity.tagIds.map(tag).filter((item) => item !== undefined) : []

  return (
    <div className={`team-row${timer ? ' running' : ''}${row.tooLong ? ' too-long' : ''}`}>
      <span className="team-status" aria-hidden="true" />
      <Avatar member={member} />
      <div className="team-main">
        <div className="team-line">
          <span className="team-login">{member.login}</span>
          {activity ? (
            <span className={`team-desc${activity.description ? '' : ' faint'}`}>
              {activity.description || t('common.noDescription')}
            </span>
          ) : (
            <span className="small muted">{t('study.noActivity')}</span>
          )}
        </div>
        {activity && (
          <div className="entry-meta">
            <ProjectChip project={project(activity.projectId)} />
            {tags.map((x) => (
              <span key={x.id} className="chip">
                {x.name}
              </span>
            ))}
            {row.tooLong && (
              <span className="chip chip-warning">
                <Icon name="clock" size={12} />
                {t('team.tooLong')}
              </span>
            )}
          </div>
        )}
      </div>
      <div className="team-side">
        <div className="team-times">
          <span className="team-clock">{timer ? formatClock(row.elapsedMs) : t('study.idle')}</span>
          {!timer && row.lastEnd && Date.parse(row.lastEnd) <= now && (
            <span className="small muted" title={dateTime(row.lastEnd)}>
              {t('study.lastActive', { time: formatDistanceStrict(new Date(row.lastEnd), new Date(now), { locale }) })}
            </span>
          )}
          <span className="small muted">{t('team.today', { time: formatHM(row.todayMs) })}</span>
        </div>
        <div className="team-progress">
          <span className="small muted">{t('study.periodTotal', { time: formatHM(row.periodMs) })}</span>
          <progress aria-label={t('study.memberProgress', { login: member.login })} max={maxDuration} value={row.periodMs} />
        </div>
        {canAct && timer && (
          <div className="entry-actions">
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
      </div>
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
