import { memo, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { HOUR_MS, studyConsistency, studyDays, type StudyActivity, type StudyWindow } from '../../domain/studyAnalytics'
import { formatHM } from '../../domain/time'
import { format, fromWallClock, wallClock } from '../../domain/zoned'
import { useI18n } from '../../i18n'
import { useWeekdays } from './useWeekdays'

const HOURS = Array.from({ length: 24 }, (_, hour) => hour)

function useHeatCursor(count: number, along: number, across: number, first = 0, resetKey = '') {
  const detailsId = useId()
  const [selected, setSelected] = useState<{ index: number; key: string }>()
  const index = Math.min(selected?.key === resetKey ? selected.index : first, Math.max(0, count - 1))
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const position = Number((event.target as HTMLElement).dataset.studyCell)
    if (!Number.isInteger(position)) return
    const movements: Partial<Record<string, number>> = { ArrowLeft: -along, ArrowRight: along, ArrowUp: -across, ArrowDown: across }
    const movement = movements[event.key]
    if (movement === undefined && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : position + (movement ?? 0)
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-study-cell="${Math.min(count - 1, Math.max(0, next))}"]`)?.focus()
  }
  return { detailsId, index, setSelected, onKeyDown }
}

const HeatCell = memo(function HeatCell({ index, level, label, active, description, row, column, state, selectionKey = '', onSelect }: {
  index: number; level: number; label: string; active: boolean; description: string; row?: number; column?: number
  state?: string; selectionKey?: string; onSelect: (selection: { index: number; key: string }) => void
}) {
  const select = () => { if (!active) onSelect({ index, key: selectionKey }) }
  return <button type="button" className="study-heat-cell" data-state={state} data-level={level} data-study-cell={index}
    style={row === undefined ? undefined : { gridRow: row, gridColumn: column }}
    aria-label={label} aria-describedby={active ? description : undefined} tabIndex={active ? 0 : -1}
    onFocus={select} onPointerEnter={select} onClick={select} />
})

export function HourHeatmap({ hours, weekdays, total, unit }: {
  hours: readonly number[]; weekdays: readonly { eligible: number }[]; total: number; unit: string
}) {
  const { t, lang, timeFormat } = useI18n()
  const labels = useWeekdays()
  const [average, setAverage] = useState(false)
  const { index, detailsId, setSelected, onKeyDown } = useHeatCursor(168, 1, 24)
  const values = useMemo(() => hours.map((ms, position) => average ? ms / (weekdays[Math.floor(position / 24)]?.eligible || 1) : ms),
    [hours, average, weekdays])
  const max = Math.max(...values)
  const share = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1 })
  const hourRanges = useMemo(() => {
    const label = (hour: number) => timeFormat === '12h'
      ? format(hour * HOUR_MS, 'h:mm a', {}, 'UTC') : `${String(hour).padStart(2, '0')}:00`
    return HOURS.map((hour) => `${label(hour)}–${label(hour + 1)}`)
  }, [timeFormat])
  const chosenWeekday = Math.floor(index / 24)
  const chosenHour = index % 24
  const occurrences = weekdays[chosenWeekday]?.eligible ?? 0
  const chosenDuration = hours[index] ?? 0
  return (
    <section className="card study-insight" data-study-chart="hours">
      <div className="row wrap study-insight-heading">
        <h3>{t('advancedStats.hourHeatmap')}</h3>
        <div className="row wrap" role="group" aria-label={t('advancedStats.heatmapMode')}>
          <button type="button" className="btn btn-sm" aria-pressed={!average} onClick={() => setAverage(false)}>{t('advancedStats.total')}</button>
          <button type="button" className="btn btn-sm" aria-pressed={average} onClick={() => setAverage(true)}>{t('advancedStats.heatmapAverage')}</button>
        </div>
      </div>
      <p className="small muted">{unit} · {t('advancedStats.hourNote')}</p>
      <div className="study-heat-scroll" onKeyDown={onKeyDown}>
        <div className="study-hour-grid">
          <span />
          {HOURS.map((hour) => <span className="study-heat-axis" key={hour}>{hour}</span>)}
          {labels.map((weekday, row) => (
            <div className="study-heat-row" key={weekday.long}>
              <span className="study-heat-axis">{weekday.short}</span>
              {HOURS.map((hour) => {
                const position = row * 24 + hour
                const value = values[position] ?? 0
                const level = value > 0 ? Math.ceil(value / max * 5) : 0
                return <HeatCell key={hour} index={position} level={level} label={`${weekday.long} ${hourRanges[hour]}`}
                  active={position === index} description={detailsId} onSelect={setSelected} />
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="study-heat-legend small muted" aria-label={t('advancedStats.heatmapLegend')}>
        <span>{formatHM(0)}</span>{[0, 1, 2, 3, 4, 5].map((level) => <i key={level} data-level={level} />)}<span>{formatHM(max)}</span>
      </div>
      <div className="study-insight-detail" id={detailsId} role="status">
        <strong>{labels[chosenWeekday]?.long} · {hourRanges[chosenHour]}</strong>
        <span>{occurrences ? t('advancedStats.hourDetail', { total: formatHM(chosenDuration),
          average: formatHM(chosenDuration / occurrences), share: share.format(total ? chosenDuration / total : 0), count: occurrences })
          : t('advancedStats.noWeekday')}</span>
      </div>
    </section>
  )
}

const CALENDAR_DAY_MS = 24 * HOUR_MS

export function AnnualHeatmap({ window, zone, now, activity, describeProject, unit }: {
  window: StudyWindow; zone: string; now: number; activity: StudyActivity; unit: string
  describeProject: (id: string | null) => { name: string; color: string }
}) {
  const { t, lang, locale } = useI18n()
  const labels = useWeekdays()
  const firstYear = wallClock(window.start, zone).year
  const lastYear = wallClock(window.end - 1, zone).year
  const defaultYear = wallClock(Math.min(Math.max(now, window.start), window.end - 1), zone).year
  const [pickedYear, setYear] = useState<number>()
  const year = pickedYear !== undefined && pickedYear >= firstYear && pickedYear <= lastYear ? pickedYear : defaultYear
  const years = useMemo(() => Array.from({ length: lastYear - firstYear + 1 }, (_, index) => firstYear + index), [firstYear, lastYear])
  const days = useMemo(() => studyDays({ start: fromWallClock(year, 0, 1, 0, 0, zone).getTime(),
    end: fromWallClock(year + 1, 0, 1, 0, 0, zone).getTime() }, zone), [year, zone])
  const dateLabels = useMemo(() => days.map((day) => format(day.start, 'PPPP', { locale }, zone)), [days, locale, zone])
  const relevant = useMemo(() => days.filter((day) => day.start >= window.start && day.start < window.end), [days, window])
  const summary = useMemo(() => studyConsistency(relevant, activity, now), [activity, relevant, now])
  const startIndex = Math.max(0, days.findIndex((day) => day.start >= window.start && day.start < window.end))
  const selectionKey = `${year}/${window.start}/${window.end}`
  const { setSelected, detailsId, index, onKeyDown } = useHeatCursor(days.length, 7, 1, startIndex, selectionKey)
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const region = scroller.current
    const target = region?.querySelector(`[data-study-cell="${startIndex}"]`)
    if (!region || !target || region.scrollWidth <= region.clientWidth) return
    const offset = target.getBoundingClientRect().left - region.getBoundingClientRect().left
    region.scrollLeft += offset - region.clientWidth / 2
  }, [startIndex, selectionKey])
  const chosen = days[index]
  if (!chosen) return null
  const chosenActivity = activity.days.get(chosen.start)
  const hoursAt = (ms: number) => ms < HOUR_MS ? (ms > 0 ? 1 : 0) : ms < 3 * HOUR_MS ? 2 : ms < 5 * HOUR_MS ? 3 : ms < 8 * HOUR_MS ? 4 : 5
  const status = (start: number) => start < window.start || start >= window.end ? 'outside' : start >= now ? 'future' : 'eligible'
  const position = (month: number, date: number) =>
    (Date.UTC(year, month, date) - Date.UTC(year, 0, 1)) / CALENDAR_DAY_MS + (days[0]?.weekday ?? 0)
  const percent = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1 })
  return (
    <section className="card study-insight" data-study-chart="year">
      <div className="row wrap study-insight-heading">
        <h3>{t('advancedStats.annualHeatmap')}</h3>
        <label className="field calendar-chart-resolution"><span>{t('advancedStats.year')}</span>
          <select className="input" value={year} onChange={(event) => setYear(Number(event.target.value))}>
            {years.map((option) => <option key={option}>{option}</option>)}
          </select>
        </label>
      </div>
      <p className="small muted">{unit} · {t('advancedStats.yearNote')}</p>
      <p className="small">{t('advancedStats.yearSummary', { total: formatHM(summary.ms), active: summary.active,
        share: summary.eligible ? percent.format(summary.active / summary.eligible) : '—', streak: summary.longest })}</p>
      <div className="study-heat-scroll" ref={scroller} onKeyDown={onKeyDown}>
        <div className="study-year-grid">
          {labels.map((name, row) => <span key={name.long} className="study-heat-axis study-year-weekday" style={{ gridRow: row + 2 }}>{name.short}</span>)}
          {days.filter((day) => day.date === 1).map((day) => <span className="study-heat-axis study-year-month" key={day.key}
            style={{ gridColumn: 2 + Math.floor(position(day.month, day.date) / 7) }}>{format(day.start, 'MMM', { locale }, zone)}</span>)}
          {days.map((day, offset) => {
            const column = 2 + Math.floor(position(day.month, day.date) / 7)
            return <HeatCell key={day.key} index={offset} level={hoursAt(activity.days.get(day.start)?.ms ?? 0)}
              state={status(day.start)} column={column} row={day.weekday + 2} label={dateLabels[offset] ?? day.key}
              active={offset === index} description={detailsId} selectionKey={selectionKey} onSelect={setSelected} />
          })}
        </div>
      </div>
      <div className="study-heat-legend small muted" aria-label={t('advancedStats.heatmapLegend')}>
        {['0', '<1', '1–3', '3–5', '5–8', '8+'].map((label, level) => <span key={label}><i data-level={level} /> {label} h</span>)}
        <span><i data-state="future" /> {t('advancedStats.future')}</span>
        <span><i data-state="outside" /> {t('advancedStats.outside')}</span>
      </div>
      <div className="study-insight-detail" id={detailsId} role="status">
        <strong>{dateLabels[index]}</strong>
        {status(chosen.start) === 'eligible' ? <>
          <span>{t('advancedStats.dayDetail', { total: formatHM(chosenActivity?.ms ?? 0), count: chosenActivity?.count ?? 0 })}</span>
          {chosenActivity && chosenActivity.projects.size > 0 && <ul className="study-detail-projects">
            {[...chosenActivity.projects].sort((first, second) => second[1] - first[1]).map(([id, duration]) => {
              const { name, color } = describeProject(id)
              return <li key={id ?? ''}><i className="dot" style={{ background: color }} /> {name} · {formatHM(duration)}</li>
            })}</ul>}
        </> : <span>{t(`advancedStats.${status(chosen.start)}`)}</span>}
      </div>
    </section>
  )
}
