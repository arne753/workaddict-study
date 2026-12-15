import { useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { TipButton } from '../../components/InfoTip'
import { HOUR_MS, sessionMeasures, studyHistogram, type StudyActivity, type StudyDay, type StudyWindow } from '../../domain/studyAnalytics'
import { cumulativeStudy, type StudyResolution } from '../../domain/studyComparisons'
import { memberName } from '../../domain/displayName'
import { formatHM } from '../../domain/time'
import { format } from '../../domain/zoned'
import { useI18n } from '../../i18n'
import { useMembers } from '../data/hooks'
import { useWeekdays } from './useWeekdays'

const MEMBER_COLORS = ['#008777', '#bd4a8f', '#cb6300', '#3785c3']
const MEMBER_LIMIT = MEMBER_COLORS.length
const TOOLTIP = { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', fontSize: 13 }
const AXIS_TICK = { fill: 'var(--text-muted)', fontSize: 12 }
const CHART_MARGIN = { top: 8, right: 12, left: 0, bottom: 8 }
const HOURS_TICK = (value: number) => `${value} h`

interface PeriodSeries {
  window: StudyWindow
  days: readonly StudyDay[]
  activity: StudyActivity
}

export function CumulativeChart({ current, previous, members, unit, zone, resolution }: {
  current: PeriodSeries; previous?: PeriodSeries; members: readonly string[]; unit: string; zone: string; resolution: StudyResolution
}) {
  const { t, locale } = useI18n()
  const roster = useMembers({ enabled: false }).data
  const label = (login: string) => memberName(roster?.find((person) => person.login === login) ?? { login })
  const [picked, setPicked] = useState<string[]>([])
  const [total, setTotal] = useState(true)
  const [prior, setPrior] = useState(true)
  const selected = useMemo(() => picked.filter((login) => members.includes(login)), [members, picked])
  const points = useMemo(() => {
    const primary = cumulativeStudy(current.window, current.days, current.activity, resolution, zone, selected)
    const earlier = previous ? cumulativeStudy(previous.window, previous.days, previous.activity, resolution, zone) : []
    const label = (period: StudyWindow) => format(period.start, resolution === 'month' ? 'MMM yy' : 'd MMM', { locale }, zone)
    return Array.from({ length: Math.max(primary.length, earlier.length) }, (_, index) => {
      const currentPoint = primary[index]
      const previousPoint = earlier[index]
      return {
        label: label((currentPoint ?? previousPoint)!),
        title: [currentPoint && label(currentPoint), previousPoint && label(previousPoint)].filter(Boolean).join(' / '),
        current: currentPoint ? currentPoint.total / HOUR_MS : null,
        previous: previousPoint ? previousPoint.total / HOUR_MS : null,
        ...Object.fromEntries(selected.map((login, position) => [`member:${login}`,
          currentPoint ? (currentPoint.members[position] ?? 0) / HOUR_MS : null])),
      }
    })
  }, [current, previous, selected, resolution, zone, locale])
  const displayed = total || (prior && Boolean(previous)) || selected.length > 0

  return (
    <section className="card study-insight" data-study-chart="cumulative">
      <h3>{t('advancedStats.cumulative')}</h3>
      <p className="small muted">{unit} · {t('advancedStats.cumulativeNote')}</p>
      <div className="row wrap study-chart-legend" role="group" aria-label={t('advancedStats.chartSeries')}>
        <button type="button" className="btn btn-sm" aria-pressed={total} onClick={() => setTotal(!total)}>
          <span className="dot" style={{ background: 'var(--accent)' }} />{t('advancedStats.currentPeriod')}
        </button>
        {previous && <button type="button" className="btn btn-sm" aria-pressed={prior} onClick={() => setPrior(!prior)}>
          <span className="dot" style={{ background: 'var(--text-muted)' }} />{t('advancedStats.previousPeriod')}
        </button>}
        {selected.map((login, index) => <TipButton key={login} className="btn btn-sm" aria-pressed tip={`@${login}`} aria-label={`${label(login)} ×`}
          onClick={() => setPicked(selected.filter((member) => member !== login))}>
          <span className="dot" style={{ background: MEMBER_COLORS[index] }} />{label(login)} ×
        </TipButton>)}
        {members.length > 1 && <select className="input study-member-series" value="" aria-label={t('advancedStats.memberLine')}
          disabled={selected.length === MEMBER_LIMIT || selected.length === members.length}
          onChange={(event) => { if (event.target.value) setPicked([...selected, event.target.value]) }}>
          <option value="">{t('advancedStats.memberLine')}</option>
          {members.filter((login) => !selected.includes(login)).map((login) => <option key={login} value={login} title={`@${login}`}>{label(login)}</option>)}
        </select>}
      </div>
      {points.length && displayed ? <div className="study-cumulative-chart">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} accessibilityLayer margin={CHART_MARGIN}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="label" minTickGap={28} tick={AXIS_TICK} />
            <YAxis width={47} tick={AXIS_TICK} tickFormatter={HOURS_TICK} />
            <Tooltip contentStyle={TOOLTIP} labelFormatter={(label, payload) =>
              (payload?.[0]?.payload as { title?: string } | undefined)?.title ?? label}
              formatter={(value) => formatHM(Number(value) * HOUR_MS)} />
            {total && <Line name={t('advancedStats.currentPeriod')} type="linear" dataKey="current" stroke="var(--accent)"
              strokeWidth={3} dot={points.length === 1} isAnimationActive={false} />}
            {previous && prior && <Line name={t('advancedStats.previousPeriod')} type="linear" dataKey="previous" stroke="var(--text-muted)"
              strokeWidth={2} strokeDasharray="5 4" dot={points.length === 1} isAnimationActive={false} />}
            {selected.map((login, index) => <Line key={login} name={label(login)} type="linear" dataKey={`member:${login}`} stroke={MEMBER_COLORS[index]}
              strokeWidth={2} dot={points.length === 1} isAnimationActive={false} />)}
          </LineChart>
        </ResponsiveContainer>
      </div> : <p className="small muted">{t('advancedStats.noSeries')}</p>}
    </section>
  )
}

function HorizontalChart({ rows, detailLabel }: {
  rows: { label: string; value: number | null; display: string; detail: string }[]; detailLabel: string
}) {
  const [active, setActive] = useState(0)
  const peak = Math.max(...rows.map((row) => row.value ?? 0))
  return <>
    <ul className="study-horizontal">
      {rows.map((row, index) => <li key={row.label}>
        <button type="button" aria-label={`${row.label}: ${row.detail}`} aria-pressed={active === index}
          onFocus={() => setActive(index)} onPointerEnter={() => setActive(index)} onClick={() => setActive(index)}>
          <span>{row.label}</span>
          <span className="study-bar-track" aria-hidden="true"><i style={{ width: `${peak ? (row.value ?? 0) / peak * 100 : 0}%` }} /></span>
          <span>{row.display}</span>
        </button>
      </li>)}
    </ul>
    <div className="study-insight-detail" role="status" aria-label={detailLabel}>
      <strong>{rows[active]?.label}</strong><span>{rows[active]?.detail}</span>
    </div>
  </>
}

export function WeekdayChart({ weekdays, unit }: { weekdays: readonly { eligible: number; active: number; ms: number }[]; unit: string }) {
  const { t } = useI18n()
  const labels = useWeekdays()
  const rows = weekdays.map(({ eligible, active, ms }, index) => {
    const average = eligible ? ms / eligible : null
    return { label: labels[index]!.long, value: average,
      display: average === null ? '—' : formatHM(average),
      detail: average === null ? t('advancedStats.noWeekday') : t('advancedStats.weekdayDetail', {
        average: formatHM(average), total: formatHM(ms), active, eligible,
      }),
    }
  })
  return <section className="card study-insight" data-study-chart="weekday">
    <h3>{t('advancedStats.byWeekday')}</h3>
    <p className="small muted">{unit} · {t('advancedStats.weekdayNote')}</p>
    <HorizontalChart rows={rows} detailLabel={t('advancedStats.byWeekday')} />
  </section>
}

const DURATION_BINS = ['< 15 min', '15–30 min', '30–60 min', '1–2 h', '2–3 h', '3–4 h', '4+ h']

export function SessionChart({ lengths, unit }: { lengths: readonly number[]; unit: string }) {
  const { t, lang } = useI18n()
  const summary = useMemo(() => sessionMeasures(lengths), [lengths])
  const buckets = useMemo(() => studyHistogram(lengths), [lengths])
  const percent = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1 })
  const rows = buckets.map(({ count, ms }, index) => ({
    label: DURATION_BINS[index]!, value: count, display: String(count),
    detail: t('advancedStats.histogramDetail', { count, total: formatHM(ms), share: percent.format(lengths.length ? count / lengths.length : 0) }),
  }))
  return <section className="card study-insight" data-study-chart="sessions">
    <h3>{t('advancedStats.durationHistogram')}</h3>
    <p className="small muted">{unit} · {t('advancedStats.histogramNote')}</p>
    <p className="small">{t('advancedStats.histogramSummary', { average: formatHM(summary.average), median: formatHM(summary.median) })}</p>
    <HorizontalChart rows={rows} detailLabel={t('advancedStats.durationHistogram')} />
  </section>
}
