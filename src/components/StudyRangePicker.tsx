import { memo, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { rangeFromDateKeys } from '../domain/intervals'
import { periodForDates, rangeKeys, RANGE_PRESETS, type DateKeys, type StudyPeriod } from '../domain/studyRange'
import type { DateRange } from '../domain/types'
import { dateKey, format } from '../domain/zoned'
import { useI18n } from '../i18n'
import { Icon } from './Icon'
import { Popover } from './Popover'
import './studyRangePicker.css'

const NARROW = '(max-width: 680px)'
const dayOf = (key: string) => new Date(`${key}T00:00:00.000Z`)
const keyOf = (date: Date) => date.toISOString().slice(0, 10)
const weekdayOf = (date: Date) => (date.getUTCDay() + 6) % 7
const sortedDates = (first: string, last: string): DateKeys =>
  first <= last ? { from: first, to: last } : { from: last, to: first }

function shiftDays(date: Date, count: number) {
  const result = new Date(date)
  result.setUTCDate(result.getUTCDate() + count)
  return result
}

function monthStart(date: Date) {
  const result = new Date(date)
  result.setUTCDate(1)
  return result
}

function monthEnd(date: Date) {
  const result = new Date(date)
  result.setUTCMonth(result.getUTCMonth() + 1, 0)
  return result
}

function shiftMonths(date: Date, count: number) {
  const result = monthStart(date)
  result.setUTCMonth(result.getUTCMonth() + count)
  result.setUTCDate(Math.min(date.getUTCDate(), monthEnd(result).getUTCDate()))
  return result
}

function subscribeWidth(notify: () => void) {
  const media = window.matchMedia?.(NARROW)
  media?.addEventListener('change', notify)
  return () => media?.removeEventListener('change', notify)
}

interface RangeProps {
  value: StudyPeriod
  range: DateRange
  today: Date
  zone: string
  onChange: (choice: StudyPeriod) => void
  buttonId?: string
  datesPending?: boolean
}

export const StudyRangePicker = memo(function StudyRangePicker({ buttonId, datesPending, ...props }: RangeProps) {
  const { t, locale } = useI18n()
  const { value, range, zone } = props
  const keys = rangeKeys(range, zone)
  const preset = t(`stats.presets.${value.preset}`)
  const from = format(range.from, keys.from.slice(0, 4) === keys.to.slice(0, 4) && keys.from !== keys.to ? 'MMM d' : 'PP', { locale }, zone)
  const dates = datesPending ? null : keys.from === keys.to ? from : `${from} – ${format(range.to, 'PP', { locale }, zone)}`
  return (
    <Popover buttonId={buttonId} label={`${t('stats.range')}: ${preset}${dates ? `, ${dates}` : ''}`} hasPopup="dialog" restoreFocus
      align="end" buttonClassName="btn range-trigger" popClassName="study-range-pop"
      button={<><Icon name="calendar" size={17} /><span><strong>{preset}</strong>{dates && <> <span className="muted">{dates}</span></>}</span><Icon name="chevron" size={14} /></>}
    >
      {(close) => <RangePanel {...props} close={close} keys={keys} />}
    </Popover>
  )
})

function RangePanel({ value, today, zone, onChange, close, keys }: RangeProps & { close: () => void; keys: DateKeys }) {
  const { t, lang } = useI18n()
  const todayKey = dateKey(today, zone)
  const narrow = useSyncExternalStore(subscribeWidth, () => window.matchMedia?.(NARROW).matches ?? false)
  const calendarCount = narrow ? 1 : 2
  const initial = value.preset === 'thisYear' || value.preset === 'allTime' ? todayKey : keys.from
  const [month, setMonth] = useState(() => monthStart(dayOf(initial)))
  const [cursor, setCursor] = useState(initial)
  const [anchor, setAnchor] = useState<string>()
  const [hover, setHover] = useState<string>()
  const [draft, setDraft] = useState<DateKeys>()
  const [custom, setCustom] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const focusDate = useRef<string>(null)
  const startKey = keyOf(month)
  const endKey = keyOf(monthEnd(shiftMonths(month, calendarCount - 1)))
  const focusKey = cursor >= startKey && cursor <= endKey ? cursor : startKey
  const shown = anchor ? sortedDates(anchor, hover ?? anchor) : draft ?? (!custom ? keys : undefined)
  const calendars = useMemo(() => {
    const formatDay = new Intl.DateTimeFormat(lang, { dateStyle: 'full', timeZone: 'UTC' })
    const formatMonth = new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' })
    const shortWeekday = new Intl.DateTimeFormat(lang, { weekday: 'short', timeZone: 'UTC' })
    const longWeekday = new Intl.DateTimeFormat(lang, { weekday: 'long', timeZone: 'UTC' })
    return Array.from({ length: calendarCount }, (_, index) => {
      const current = shiftMonths(month, index)
      const first = shiftDays(current, -weekdayOf(current))
      const key = keyOf(current).slice(0, 7)
      return {
        key,
        label: formatMonth.format(current),
        weekdays: Array.from({ length: 7 }, (_, weekday) => {
          const date = shiftDays(first, weekday)
          return { short: shortWeekday.format(date), long: longWeekday.format(date) }
        }),
        weeks: Array.from({ length: 6 }, (_, week) => Array.from({ length: 7 }, (_, weekday) => {
          const date = shiftDays(first, week * 7 + weekday)
          const cell = keyOf(date)
          return { date, key: cell, label: formatDay.format(date), valid: cell.startsWith(key) && !!rangeFromDateKeys(cell, cell, zone) }
        })),
      }
    })
  }, [month, calendarCount, lang, zone])

  useLayoutEffect(() => {
    if (!focusDate.current) return
    panel.current?.querySelector<HTMLButtonElement>(`[data-date="${focusDate.current}"]`)?.focus()
    focusDate.current = null
  })

  function choose(choice: StudyPeriod) {
    onChange(choice)
    close()
  }

  function pick(key: string) {
    setCustom(true)
    setCursor(key)
    if (anchor) {
      const next = sortedDates(anchor, key)
      if (rangeFromDateKeys(next.from, next.to, zone)) setDraft(next)
      setAnchor(undefined)
      setHover(undefined)
    } else {
      setDraft(undefined)
      setAnchor(key)
      setHover(undefined)
    }
  }

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
      return
    }
    const key = (event.target as HTMLElement).dataset.date
    if (!key) return
    const day = dayOf(key)
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
    const weekday = weekdayOf(day)
    const offset = offsets[event.key]
    const next = offset !== undefined ? shiftDays(day, offset) :
      event.key === 'Home' ? shiftDays(day, -weekday) :
      event.key === 'End' ? shiftDays(day, 6 - weekday) :
      event.key === 'PageUp' || event.key === 'PageDown' ? shiftMonths(day, event.key === 'PageUp' ? -1 : 1) : null
    if (!next) return
    event.preventDefault()
    const nextKey = keyOf(next)
    if (nextKey < startKey || nextKey > endKey) setMonth(monthStart(next))
    focusDate.current = nextKey
    setCursor(nextKey)
    if (anchor) setHover(nextKey)
  }

  return (
    <div className="range-panel" role="dialog" aria-label={t('stats.range')} onKeyDown={handleKey} ref={panel}>
      <div className="range-presets" aria-label={t('stats.range')} role="group">
        {RANGE_PRESETS.map((preset) => (
          <button key={preset} type="button" className="range-preset" autoFocus={!custom && value.preset === preset}
            aria-pressed={!custom && value.preset === preset} onClick={() => choose({ preset })}>
            {t(`stats.presets.${preset}`)}
          </button>
        ))}
        <button type="button" className="range-preset" autoFocus={value.preset === 'custom'}
          aria-pressed={custom || value.preset === 'custom'} onClick={() => {
            setCustom(true)
            setAnchor(undefined)
            setDraft(undefined)
            panel.current?.querySelector<HTMLButtonElement>(`[data-date="${focusKey}"]`)?.focus()
          }}>{t('stats.presets.custom')}</button>
      </div>
      <div className="range-dates">
        <div className="range-month-controls">
          <button type="button" className="range-nav" aria-label={t('stats.previousMonth')}
            onClick={() => setMonth(shiftMonths(month, -1))}><Icon name="chevron" size={16} /></button>
          <button type="button" className="range-nav" aria-label={t('stats.nextMonth')}
            onClick={() => setMonth(shiftMonths(month, 1))}><Icon name="chevron" size={16} /></button>
        </div>
        <div className="range-calendars" data-single={narrow || undefined} onMouseLeave={() => setHover(undefined)}>
          {calendars.map(({ key: monthKey, label, weekdays, weeks }) => (
              <table className="range-calendar" role="grid" key={monthKey} aria-label={label} aria-multiselectable="true">
                <caption>{label}</caption>
                <thead><tr>{weekdays.map((day) => (
                  <th key={day.long} scope="col" aria-label={day.long}>{day.short}</th>
                ))}</tr></thead>
                <tbody>{weeks.map((week) => (
                  <tr key={week[0]?.key}>{week.map(({ date, key, label, valid }) => {
                    if (!key.startsWith(monthKey)) return <td key={key} />
                    const selected = !!shown && key >= shown.from && key <= shown.to
                    return (
                      <td key={key} role="gridcell" aria-selected={selected} data-selected={selected || undefined}
                        data-start={key === shown?.from || undefined} data-end={key === shown?.to || undefined}>
                        <button type="button" className="range-day" data-date={key}
                          tabIndex={key === focusKey ? 0 : -1} aria-current={key === todayKey ? 'date' : undefined}
                          aria-label={label}
                          disabled={!valid} onClick={() => pick(key)}
                          onMouseEnter={() => anchor && setHover(key)}>{date.getUTCDate()}</button>
                      </td>
                    )
                  })}</tr>
                ))}</tbody>
              </table>
          ))}
        </div>
        <div className="range-footer">
          <span className="small muted" role="status">{t(draft ? 'stats.confirmRange' : anchor ? 'stats.pickEndDate' : 'stats.pickStartDate')}</span>
          <button className="btn btn-primary" type="button" disabled={!draft}
            onClick={() => draft && choose(periodForDates(draft, today, zone))}>{t('stats.applyRange')}</button>
        </div>
      </div>
    </div>
  )
}
