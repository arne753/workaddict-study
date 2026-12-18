import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Spinner } from '../../components/bits'
import { Modal } from '../../components/Modal'
import { overlapMs, runningEntries, sessionKey } from '../../domain/intervals'
import { durationMs, formatHM } from '../../domain/time'
import { memberName } from '../../domain/displayName'
import type { TimeEntry } from '../../domain/types'
import { dateKey, format, fromDateKey } from '../../domain/zoned'
import { useI18n } from '../../i18n'
import { usePref } from '../../prefs'
import { useZone } from '../../timeZone'
import { useSessionData } from '../auth/AuthContext'
import { useAccess, useAllEntries, useLookups, useTimers } from '../data/hooks'
import { EntryEditModal } from '../tracker/EntryEditModal'
import { useNow } from '../tracker/useNow'
import {
  CALENDAR_MINUTES,
  CALENDAR_VIEWS,
  calendarDays,
  calendarWindow,
  dayTimeline,
  stepCalendar,
  type CalendarDay,
  type CalendarView,
} from './calendar'
import './calendar.css'

const HOURS = Array.from({ length: 25 }, (_, hour) => hour)
const ZOOM_LEVELS = [36, 56, 80]

function TimeGrid({
  days,
  zone,
  today,
  hourHeight,
  renderSession,
}: {
  days: CalendarDay[]
  zone: string
  today: string
  hourHeight: number
  renderSession: (
    entry: TimeEntry,
    start: number,
    end: number,
    position?: CSSProperties,
    clockChange?: boolean,
  ) => React.ReactNode
}) {
  const { t, locale } = useI18n()
  const scroll = useRef<HTMLDivElement>(null)
  const lastHeight = useRef(0)
  const timelines = useMemo(() => days.map((day) => dayTimeline(day, zone)), [days, zone])
  const firstMinute = Math.min(
    ...timelines.flatMap(({ blocks }) => blocks.map(({ minute }) => minute)),
  )
  useLayoutEffect(() => {
    if (!scroll.current || lastHeight.current === hourHeight) return
    const hour = lastHeight.current
      ? scroll.current.scrollTop / lastHeight.current
      : Number.isFinite(firstMinute)
        ? Math.max(0, Math.floor(firstMinute / 60) - 1)
        : 8
    scroll.current.scrollTop = hour * hourHeight
    lastHeight.current = hourHeight
  }, [firstMinute, hourHeight])

  return (
    <div
      ref={scroll}
      className={`time-grid-scroll ${days.length === 1 ? 'time-grid-single' : ''}`}
      role="region"
      aria-label={t('study.timeGrid')}
      tabIndex={0}
      style={{ '--columns': days.length, '--hour-height': `${hourHeight}px` } as CSSProperties}
    >
      <div className="time-grid">
        <div className="time-grid-corner muted small" title={zone}>
          {t('study.hours')}
        </div>
        {days.map((day, index) => {
          const key = dateKey(day.start, zone)
          return (
            <header key={key} className="time-grid-head" data-today={key === today || undefined}>
              <span className="time-grid-weekday">
                {format(day.start, 'EEE', { locale }, zone)}
              </span>
              <strong className="time-grid-date" aria-current={key === today ? 'date' : undefined}>
                {format(day.start, 'd', { locale }, zone)}
              </strong>
              <span className="time-grid-total" title={t('study.dayTotal')}>
                {formatHM(day.totalMs)}
                {timelines[index]?.clockChange && (
                  <abbr title={t('study.clockChange')}> · DST</abbr>
                )}
              </span>
            </header>
          )
        })}
        <div className="time-grid-axis" aria-hidden="true">
          {HOURS.map((hour) => (
            <span key={hour} style={{ top: `${(hour / 24) * 100}%` }}>
              {String(hour).padStart(2, '0')}:00
            </span>
          ))}
        </div>
        {days.map((day, index) => {
          const key = dateKey(day.start, zone)
          const timeline = timelines[index]!
          return (
            <section
              key={key}
              aria-label={format(day.start, 'PPPP', { locale }, zone)}
              className="time-grid-column"
              data-today={key === today || undefined}
            >
              {timeline.blocks.map(({ entry, start, end, minute, minutes, lane, lanes }) =>
                renderSession(
                  entry,
                  start,
                  end,
                  {
                    top: `${(minute / CALENDAR_MINUTES) * 100}%`,
                    height: `${(minutes / CALENDAR_MINUTES) * 100}%`,
                    insetInlineStart: `${(lane / lanes) * 100}%`,
                    width: `${100 / lanes}%`,
                  },
                  timeline.clockChange,
                ),
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}

export default function CalendarPage() {
  const { t, time, dateTime, locale } = useI18n()
  const zone = useZone()
  const { adapter, user } = useSessionData()
  const access = useAccess()
  const query = useAllEntries({ live: true })
  const timers = useTimers()
  const lookups = useLookups()
  const [view, setView] = useState<CalendarView>('week')
  const [date, setDate] = useState(() => new Date())
  const [member, setMember] = useState(user.login)
  const [zoom, setZoom] = useState(1)
  const [descriptionVisibility, setDescriptionVisibility] = usePref('calendarShowText')
  const showDescriptions = descriptionVisibility === 'yes'
  const [selectedKey, setSelectedKey] = useState('')
  const [editing, setEditing] = useState(false)
  const running = useMemo(
    () => (timers.data ?? []).filter((entry) => !member || entry.login === member),
    [timers.data, member],
  )
  const now = useNow(true, running.length ? 1000 : 60_000)
  const today = dateKey(now, zone)
  const window = useMemo(() => calendarWindow(date, view, zone), [date, view, zone])
  const overlaps = useCallback((entry: TimeEntry) => overlapMs(
    Date.parse(entry.start), Date.parse(entry.end), window.first.getTime(), window.until.getTime(),
  ) > 0, [window])
  const entries = useMemo(
    () => (query.data ?? []).filter((entry) => (!member || entry.login === member) && overlaps(entry)),
    [query.data, member, overlaps],
  )
  const completed = useMemo(() => new Set(query.data?.map(sessionKey)), [query.data])
  const liveUntil = running.length && now >= window.first.getTime() ? now : 0
  const active = useMemo(() => runningEntries(running, completed, liveUntil).filter(overlaps), [running, completed, liveUntil, overlaps])
  const liveKeys = useMemo(() => new Set(active.map(sessionKey)), [active])
  const members = useMemo(
    () =>
      [
        ...new Set([
          user.login,
          ...lookups.members.map(({ login }) => login),
          ...(query.data ?? []).map(({ login }) => login),
          ...(timers.data ?? []).map(({ login }) => login),
        ]),
      ].sort(),
    [user.login, lookups.members, query.data, timers.data],
  )
  const days = useMemo(
    () => calendarDays(date, view, [...entries, ...active], zone),
    [date, view, entries, active, zone],
  )
  const title =
    view === 'month'
      ? format(date, 'LLLL yyyy', { locale }, zone)
      : view === 'day'
        ? format(date, 'PPPP', { locale }, zone)
        : `${format(days[0]!.start, 'PP', { locale }, zone)} – ${format(days.at(-1)!.start, 'PP', { locale }, zone)}`
  const selected = selectedKey
    ? entries.find((entry) => sessionKey(entry) === selectedKey) ?? active.find((entry) => sessionKey(entry) === selectedKey)
    : undefined
  const canEdit =
    selected &&
    !liveKeys.has(selectedKey) &&
    !adapter.readOnly &&
    (selected.login === user.login || access.can('editOthersEntries'))
  const close = useCallback(() => {
    setSelectedKey('')
    setEditing(false)
  }, [])
  const renderSession = (
    entry: TimeEntry,
    start: number,
    end: number,
    position?: CSSProperties,
    clockChange?: boolean,
  ) => {
    const key = sessionKey(entry)
    const isRunning = liveKeys.has(key)
    const project = lookups.project(entry.projectId)
    const name = project?.name ?? t('common.noProject')
    const description = entry.description || t('common.noDescription')
    const length = formatHM(end - start)
    const when = (instant: string) =>
      clockChange ? `${dateTime(instant)} ${format(instant, 'OOOO', {}, zone)}` : dateTime(instant)
    const person = memberName(lookups.member(entry.login))
    const label = `${name} · ${description} · ${person} · ${when(entry.start)} – ${isRunning ? t('study.running') : when(entry.end)} · ${formatHM(durationMs(entry.start, entry.end))}`
    return (
      <button
        className={`calendar-entry ${position ? 'calendar-session' : ''}`}
        type="button"
        key={`${key}/${start}`}
        style={{ ...position, '--calendar-color': project?.color } as CSSProperties}
        data-hide-description={position && !showDescriptions ? '' : undefined}
        aria-label={label}
        title={`${label}\n${time(start)} – ${time(end)} · ${length}`}
        onClick={() => setSelectedKey(key)}
      >
        <span className="calendar-session-meta">
          <strong>{name}</strong>
          <span>{length}</span>
        </span>
        {(!position || ((end - start) / 3_600_000) * ZOOM_LEVELS[zoom]! >= 44) && (
          <span className="calendar-entry-description">{description}</span>
        )}
        {(!position || !member) && <span className="calendar-session-member" title={`@${entry.login}`}>{person}</span>}
      </button>
    )
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('nav.calendar')}</h1>
          <p className="muted small calendar-subtitle">{t('study.calendarSubtitle', { zone })}</p>
        </div>
      </div>
      <section className="card study-calendar" aria-label={t('nav.calendar')} data-tour="calendar">
        <div className="calendar-toolbar">
          <div className="row wrap calendar-heading">
            <button
              type="button"
              className="btn btn-icon"
              aria-label={t(`study.previous_${view}`)}
              onClick={() => setDate(stepCalendar(date, view, -1, zone))}
            >
              ‹
            </button>
            <button type="button" className="btn" onClick={() => setDate(new Date())}>
              {t('stats.presets.today')}
            </button>
            <button
              type="button"
              className="btn btn-icon"
              aria-label={t(`study.next_${view}`)}
              onClick={() => setDate(stepCalendar(date, view, 1, zone))}
            >
              ›
            </button>
            <label className="calendar-date-picker">
              <span>{title}</span>
              <input
                aria-label={t('manual.date')}
                className="input"
                type="date"
                value={dateKey(date, zone)}
                onChange={(event) => {
                  const next = fromDateKey(event.target.value, zone)
                  if (next && dateKey(next, zone) === event.target.value) setDate(next)
                }}
              />
            </label>
          </div>
          <div className="row wrap calendar-controls">
            <select
              className="input"
              aria-label={t('study.member')}
              value={member}
              onChange={(event) => setMember(event.target.value)}
            >
              <option value="">{t('study.allMembers')}</option>
              {members.map((login) => (
                <option key={login} value={login}>
                {login === user.login ? t('study.myCalendar') : memberName(lookups.member(login))}
                </option>
              ))}
            </select>
            <select
              className="input"
              aria-label={t('study.calendarView')}
              value={view}
              onChange={(event) => setView(event.target.value as CalendarView)}
            >
              {CALENDAR_VIEWS.map((item) => (
                <option key={item} value={item}>
                  {t(`study.${item}`)}
                </option>
              ))}
            </select>
            {view !== 'month' && (
              <div className="row wrap calendar-display-controls">
                <div className="row calendar-zoom" role="group" aria-label={t('study.zoom')}>
                  <button
                    className="btn btn-icon"
                    type="button"
                    aria-label={t('study.zoomOut')}
                    disabled={zoom === 0}
                    onClick={() => setZoom(zoom - 1)}
                  >
                    −
                  </button>
                  <button
                    className="btn btn-icon"
                    type="button"
                    aria-label={t('study.zoomIn')}
                    disabled={zoom === ZOOM_LEVELS.length - 1}
                    onClick={() => setZoom(zoom + 1)}
                  >
                    +
                  </button>
                </div>
                <button
                  className="btn"
                  type="button"
                  role="switch"
                  aria-checked={showDescriptions}
                  onClick={() => setDescriptionVisibility(showDescriptions ? 'no' : 'yes')}
                >
                  <span className="calendar-text-switch" aria-hidden="true" />
                  {t('study.calendarShowDescriptions')}
                </button>
              </div>
            )}
          </div>
        </div>
        {(query.isError || timers.isError) && (
          <p role="alert" className="muted calendar-notice">
            {t('study.syncError')}
          </p>
        )}
        {view !== 'day' && <p className="calendar-scroll-hint small muted">{t('study.calendarScrollHint')}</p>}
        {query.isPending || timers.isPending ? (
          <Spinner label={t('common.loading')} />
        ) : view !== 'month' ? (
          <TimeGrid
            key={`${view}/${dateKey(days[0]!.start, zone)}/${member}`}
            days={days}
            zone={zone}
            today={today}
            hourHeight={ZOOM_LEVELS[zoom]!}
            renderSession={renderSession}
          />
        ) : (
          <div className="calendar-month-scroll" role="region" aria-label={t('study.month')} tabIndex={0}>
            <div className="calendar-grid calendar-month">
              {days.map((day) => (
                <section
                  key={day.start.getTime()}
                  className={day.inMonth ? 'calendar-day' : 'calendar-day outside-month'}
                  data-today={dateKey(day.start, zone) === today || undefined}
                >
                  <h3>
                    {format(day.start, 'EEE d', { locale }, zone)}{' '}
                    <span className="muted small">{formatHM(day.totalMs)}</span>
                  </h3>
                  {day.blocks.map(({ entry, start, end }) => renderSession(entry, start, end))}
                </section>
              ))}
            </div>
          </div>
        )}
      </section>
      {selected &&
        (editing && canEdit ? (
          <EntryEditModal entry={selected} onClose={close} />
        ) : (
          <Modal title={t('study.entryDetails')} onClose={close}>
            <div className="stack">
              <strong>{lookups.project(selected.projectId)?.name ?? t('common.noProject')}</strong>
              <p className="study-entry-description">
                {selected.description || t('common.noDescription')}
              </p>
              <p className="muted small">
                <span title={`@${selected.login}`}>{memberName(lookups.member(selected.login))}</span> · {dateTime(selected.start)} –{' '}
                {liveKeys.has(selectedKey) ? t('study.running') : dateTime(selected.end)} ·{' '}
                {formatHM(durationMs(selected.start, selected.end))}
              </p>
              <div className="modal-actions">
                <button className="btn" type="button" onClick={close}>
                  {t('common.close')}
                </button>
                {canEdit && (
                  <button
                    className="btn btn-primary"
                    type="button"
                    onClick={() => setEditing(true)}
                  >
                    {t('entries.editTitle')}
                  </button>
                )}
              </div>
            </div>
          </Modal>
        ))}
    </>
  )
}
