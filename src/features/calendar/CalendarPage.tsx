import { useMemo, useState, type CSSProperties } from 'react'
import { Spinner } from '../../components/bits'
import { Modal } from '../../components/Modal'
import { dateKey, format, fromDateKey } from '../../domain/zoned'
import { durationMs, formatHM } from '../../domain/time'
import { sessionKey } from '../../domain/intervals'
import type { TimeEntry } from '../../domain/types'
import { useI18n } from '../../i18n'
import { useZone } from '../../timeZone'
import { useSessionData } from '../auth/AuthContext'
import { useAccess, useAllEntries, useLookups } from '../data/hooks'
import { EntryEditModal } from '../tracker/EntryEditModal'
import { StudyGroupFilter } from '../workgroups/StudyGroupFilter'
import { CALENDAR_VIEWS, calendarDays, stepCalendar, type CalendarView } from './calendar'

export default function CalendarPage() {
  const { t, time, dateTime, locale } = useI18n()
  const zone = useZone()
  const { adapter, user } = useSessionData()
  const access = useAccess()
  const query = useAllEntries({ live: true })
  const lookups = useLookups()
  const [view, setView] = useState<CalendarView>('week')
  const [date, setDate] = useState(() => new Date())
  const [member, setMember] = useState('')
  const [group, setGroup] = useState('')
  const [selected, setSelected] = useState<TimeEntry | null>(null)
  const [editing, setEditing] = useState(false)
  const groups = lookups.workspace?.study?.groups ?? []
  const groupMembers = groups.find((item) => item.id === group)?.members
  const members = useMemo(
    () =>
      [
        ...new Set([
          ...lookups.members.map(({ login }) => login),
          ...(query.data ?? []).map(({ login }) => login),
        ]),
      ].sort(),
    [lookups.members, query.data],
  )
  const days = useMemo(
    () =>
      calendarDays(
        date,
        view,
        (query.data ?? []).filter(
          (entry) =>
            (!member || entry.login === member) &&
            (!groupMembers || groupMembers.includes(entry.login)),
        ),
        zone,
      ),
    [date, view, query.data, member, groupMembers, zone],
  )
  const title =
    view === 'month'
      ? format(date, 'LLLL yyyy', { locale })
      : view === 'day'
        ? format(date, 'PPPP', { locale })
        : `${format(days[0]!.start, 'PP', { locale })} – ${format(days.at(-1)!.start, 'PP', { locale })}`
  const canEdit =
    selected &&
    !adapter.readOnly &&
    (selected.login === user.login || access.can('editOthersEntries'))
  const close = () => {
    setSelected(null)
    setEditing(false)
  }
  return (
    <>
      <div className="page-head">
        <h1>{t('nav.calendar')}</h1>
      </div>
      <section className="card study-calendar" aria-label={t('nav.calendar')}>
        <div className="row wrap study-filters">
          <label className="field">
            <span>{t('study.calendarView')}</span>
            <select
              className="input"
              value={view}
              onChange={(event) => setView(event.target.value as CalendarView)}
            >
              {CALENDAR_VIEWS.map((item) => (
                <option key={item} value={item}>
                  {t(`study.${item}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t('manual.date')}</span>
            <input
              className="input"
              type="date"
              value={dateKey(date)}
              onChange={(event) => {
                const next = fromDateKey(event.target.value)
                if (next) setDate(next)
              }}
            />
          </label>
          <label className="field">
            <span>{t('study.member')}</span>
            <select
              className="input"
              value={member}
              onChange={(event) => setMember(event.target.value)}
            >
              <option value="">{t('study.allMembers')}</option>
              {members.map((login) => (
                <option key={login}>{login}</option>
              ))}
            </select>
          </label>
          <StudyGroupFilter groups={groups} value={group} onChange={setGroup} />
        </div>
        <div className="row wrap calendar-heading">
          <button
            type="button"
            className="btn"
            onClick={() => setDate(stepCalendar(date, view, -1))}
          >
            {t('study.previous')}
          </button>
          <button type="button" className="btn" onClick={() => setDate(new Date())}>
            {t('stats.presets.today')}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => setDate(stepCalendar(date, view, 1))}
          >
            {t('study.next')}
          </button>
          <h2>{title}</h2>
        </div>
        {query.isError && (
          <p role="alert" className="muted">
            {t('study.syncError')}
          </p>
        )}
        {query.isPending ? (
          <Spinner label={t('common.loading')} />
        ) : (
          <div className={`calendar-grid calendar-${view}`}>
            {days.map((day) => (
              <section
                key={day.start.getTime()}
                className={
                  view === 'month' && !day.inMonth ? 'calendar-day outside-month' : 'calendar-day'
                }
              >
                <h3>{format(day.start, 'EEE d', { locale })}</h3>
                {day.blocks.map(({ entry, start, end }) => {
                  const project = lookups.project(entry.projectId)
                  return (
                    <button
                      className="calendar-entry"
                      type="button"
                      key={sessionKey(entry)}
                      style={{ '--calendar-color': project?.color } as CSSProperties}
                      onClick={() => setSelected(entry)}
                    >
                      <strong>{project?.name ?? t('common.noProject')}</strong>
                      <span className="calendar-entry-description">
                        {entry.description || t('common.noDescription')}
                      </span>
                      <span className="small muted">
                        {time(start)} – {time(end)} · {formatHM(end - start)}
                      </span>
                      <span className="small muted">{entry.login}</span>
                    </button>
                  )
                })}
              </section>
            ))}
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
                {selected.login} · {dateTime(selected.start)} – {dateTime(selected.end)} ·{' '}
                {formatHM(durationMs(selected.start, selected.end))}
              </p>
              {canEdit && (
                <button className="btn" type="button" onClick={() => setEditing(true)}>
                  {t('entries.editTitle')}
                </button>
              )}
            </div>
          </Modal>
        ))}
    </>
  )
}
