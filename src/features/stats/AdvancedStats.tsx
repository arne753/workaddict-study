import { memo, useCallback, useMemo, useState } from 'react'
import {
  combineStudy, measureStudy, scopedStudySessions, studyDays, studySnapshot, studyWindow, type StudyWindow,
} from '../../domain/studyAnalytics'
import type { StudyResolution } from '../../domain/studyComparisons'
import type { StudyPeriod } from '../../domain/studyRange'
import { formatHM } from '../../domain/time'
import type { Project } from '../../domain/types'
import { differenceInCalendarDays, format } from '../../domain/zoned'
import { useI18n } from '../../i18n'
import { CumulativeChart, SessionChart, WeekdayChart } from './StudyCharts'
import { AnnualHeatmap, HourHeatmap } from './StudyHeatmaps'
import { NO_PROJECT_COLOR } from './stats'
import { projectStatistics, selectedTimers, statisticsInsights, statsMinute, type StatsAnalyticsInput } from './studyStats'
import './advancedStats.css'

function useSources({ entries, timers, scope, clock }: StatsAnalyticsInput, liveUntil: number) {
  const snapshot = useMemo(() => studySnapshot(entries), [entries])
  const selected = useMemo(() => scopedStudySessions(snapshot, scope), [snapshot, scope])
  const activeUntil = timers.length ? Math.min(clock, liveUntil) : 0
  const live = useMemo(() => selectedTimers(snapshot, timers, scope, activeUntil),
    [snapshot, timers, scope, activeUntil])
  return { selected, live }
}

function useProjectNames(projects: readonly Project[]) {
  const { t } = useI18n()
  const names = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects])
  return useCallback((id: string | null) => {
    const project = id === null ? undefined : names.get(id)
    return project ?? { name: id === null ? t('common.noProject') : t('advancedStats.historicalProject', { id }), color: NO_PROJECT_COLOR }
  }, [names, t])
}

const PROJECT_COLUMNS = ['name', 'total', 'share', 'sessions', 'averageSession', 'medianSession', 'studyDays', 'lastStudied'] as const
type ProjectColumn = (typeof PROJECT_COLUMNS)[number]

export const ProjectBreakdown = memo(function ProjectBreakdown(input: StatsAnalyticsInput) {
  const { range, zone, clock, projects } = input
  const { t, lang, locale } = useI18n()
  const describeProject = useProjectNames(projects)
  const window = useMemo(() => studyWindow(range), [range])
  const days = useMemo(() => studyDays(window, zone), [window, zone])
  const { selected, live } = useSources(input, window.end)
  const asOf = statsMinute(clock)
  const base = useMemo(() => measureStudy(selected, window, days, zone, { asOf, hourly: false }), [selected, window, days, zone, asOf])
  const activity = useMemo(() => live.length ? combineStudy(base, measureStudy(live, window, days, zone, { hourly: false })) : base,
    [base, live, window, days, zone])
  const [sort, setSort] = useState<{ column: ProjectColumn; ascending: boolean }>({ column: 'total', ascending: false })
  const rows = useMemo(() => projectStatistics(activity).map((row) => ({ ...row, ...describeProject(row.id) })).sort((first, second) => {
    const left = first[sort.column]
    const right = second[sort.column]
    const order = typeof left === 'string' ? left.localeCompare(String(right), lang)
      : Number(left ?? 0) - Number(right ?? 0)
    return (sort.ascending ? order : -order) || first.name.localeCompare(second.name, lang)
  }), [activity, describeProject, sort, lang])
  const percentage = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1 })
  const sortOptions = PROJECT_COLUMNS.flatMap((column) => [false, true].map((ascending) => ({ column, ascending })))
  return <section className="card stats-project-details">
    <div className="card-head"><h2>{t('stats.byProject')}</h2>
      <label className="study-mobile-sort small muted">{t('stats.sortProjects')}
        <select className="input" value={sortOptions.findIndex((option) => option.column === sort.column && option.ascending === sort.ascending)}
          onChange={(event) => { const next = sortOptions[Number(event.target.value)]; if (next) setSort(next) }}>
          {sortOptions.map(({ column, ascending }, index) => <option key={index} value={index}>
            {t(`advancedStats.${column}`)} · {t(ascending ? 'stats.ascending' : 'stats.descending')}
          </option>)}
        </select>
      </label>
    </div>
    <div className="table-wrap" role="region" aria-label={t('stats.byProject')} tabIndex={0}>
      <table className="table" role="table">
        <thead role="rowgroup"><tr role="row">{PROJECT_COLUMNS.map((column) => <th key={column} scope="col" role="columnheader" className={column === 'name' ? undefined : 'num'}
          aria-label={t(`advancedStats.${column}`)}
          aria-sort={sort.column === column ? (sort.ascending ? 'ascending' : 'descending') : undefined}>
          <button type="button" className="study-sort" onClick={() => setSort({ column,
            ascending: sort.column === column ? !sort.ascending : column === 'name' })}>
            {t(`advancedStats.${column}`)}{sort.column === column && <span aria-hidden="true"> {sort.ascending ? '↑' : '↓'}</span>}
          </button>
        </th>)}</tr></thead>
        <tbody role="rowgroup">{rows.map((row) => {
          const age = row.lastStudied === null ? null : differenceInCalendarDays(clock, row.lastStudied, zone)
          const values = [formatHM(row.total), percentage.format(row.share), row.sessions,
            row.hasCompleted ? formatHM(row.averageSession) : '—', row.hasCompleted ? formatHM(row.medianSession) : '—', row.studyDays,
            row.lastStudied === null ? '—' : <>{format(row.lastStudied, 'PP', { locale }, zone)}
              <span className="small muted study-project-age">{age ? t('advancedStats.daysAgo', { count: age }) : t('advancedStats.today')}</span></>]
          return <tr key={row.id ?? ''} role="row">
            <th scope="row" role="rowheader"><span className="row"><span className="dot" style={{ background: row.color }} />{row.name}</span></th>
            {PROJECT_COLUMNS.slice(1).map((column, index) => <td key={column} role="cell" className="num">
              <span className="study-project-label small muted" aria-hidden="true">{t(`advancedStats.${column}`)}</span>{values[index]}
            </td>)}
          </tr>
        })}</tbody>
      </table>
    </div>
    <p className="small muted study-project-note">{t('advancedStats.projectNote')}</p>
  </section>
})

function PeriodComparison({ current, previous, elapsed, zone, incomplete }: {
  current: { window: StudyWindow; ms: number }; previous: { window: StudyWindow; ms: number }[]; elapsed: boolean; zone: string
  incomplete: boolean
}) {
  const { t, lang, locale } = useI18n()
  const percentage = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1 })
  const delta = current.ms - (previous[0]?.ms ?? 0)
  const maximum = Math.max(current.ms, ...previous.map(({ ms }) => ms))
  const change = previous[0]?.ms ? percentage.format(Math.abs(delta) / previous[0].ms) : null
  return <section className="card study-insight" data-study-chart="comparison">
    <h3>{t('advancedStats.comparison')}</h3>
    {!previous.length ? <p className="small muted">{t('advancedStats.noComparison')}</p> : <>
      <p className="small muted">{t(elapsed ? 'advancedStats.elapsedComparison' : 'advancedStats.fullComparison')}</p>
      {!incomplete && <p className="study-period-change"><strong>{delta > 0 ? '+' : delta < 0 ? '−' : ''}{formatHM(Math.abs(delta))}</strong>
        <span>{change !== null ? `${delta > 0 ? '+' : delta < 0 ? '−' : ''}${change}`
          : t(current.ms ? 'advancedStats.newActivity' : 'advancedStats.noActivity')}</span>
      </p>}
      <ul className="study-period-bars">
        {[current, ...previous].map(({ window, ms }, index) => <li key={window.start}>
          <span>{index === 0 ? t('advancedStats.currentPeriod') :
            `${format(window.start, 'PP', { locale }, zone)} – ${format(Math.max(window.start, window.end - 1), 'PP', { locale }, zone)}`}</span>
          <span className="study-bar-track" aria-hidden="true"><i style={{ width: `${maximum ? ms / maximum * 100 : 0}%` }} /></span>
          <strong>{formatHM(ms)}</strong>
        </li>)}
      </ul>
    </>}
  </section>
}

export default memo(function AdvancedStats(input: StatsAnalyticsInput & {
  period: StudyPeriod['preset']; resolution: StudyResolution; members: readonly string[]; incomplete: boolean
}) {
  const { entries, timers, range, clock, zone, period, resolution, members, projects, incomplete, scope } = input
  const { t, lang, locale } = useI18n()
  const describeProject = useProjectNames(projects)
  const { window, currentWindow, days, activity, previousWindow, earlierDays, earlierActivity, comparison,
    consistency, completed, best, containsToday } = useMemo(() => statisticsInsights({ entries, timers, range, clock, zone, scope, projects }, period),
    [entries, timers, range, clock, zone, scope, projects, period])
  const percentage = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1 })
  const unit = t(members.length > 1 ? 'advancedStats.personHours' : 'advancedStats.individualTime')
  const length = activity.lengths.length
  const metrics = [
    ['averageSession', length ? formatHM(completed.average) : '—'], ['medianSession', length ? formatHM(completed.median) : '—'],
    ['longestSession', length ? formatHM(completed.longest) : '—'], ['studyDays', consistency.active],
    ['missedDays', consistency.missed], ['studyDayShare', consistency.eligible ? percentage.format(consistency.active / consistency.eligible) : '—'],
    ['averageActiveDay', consistency.active ? formatHM(activity.ms / consistency.active) : '—'],
    [containsToday ? 'currentStreak' : 'endingStreak', t('advancedStats.dayCount', { count: consistency.ending })],
    ['longestStreak', t('advancedStats.dayCount', { count: consistency.longest })],
    ['topProject', best.bestProject !== null ? `${describeProject(best.bestProject).name} · ${formatHM(best.projectTime)}` : '—'],
    ['busiestDay', best.busiest !== null ? `${format(best.busiest, 'PP', { locale }, zone)} · ${formatHM(best.dayTime)}` : '—'],
  ]
  if (members.length > 1) metrics.push(['averageMember', formatHM(activity.ms / members.length)])
  return <section className="advanced-stats" aria-labelledby="advanced-stats-heading">
    <div><h2 id="advanced-stats-heading">{t('advancedStats.title')}</h2>
      <p className="small muted">{unit} · {t('advancedStats.scopeNote')}</p></div>
    {incomplete && <p className="study-insight-notice small" role="status">{t('advancedStats.incomplete')}</p>}
    {scope.members?.size === 0 || scope.projects?.size === 0 ? <p className="small muted">{t('advancedStats.emptyFilters')}</p> : <>
      <dl className="study-metrics">{metrics.map(([key, value]) => <div className="card study-metric" key={key}>
        <dt>{t(`advancedStats.${key}`)}</dt><dd>{value}</dd>
      </div>)}</dl>
      <p className="small muted">{t(members.length > 1 ? 'advancedStats.teamStreakNote' : 'advancedStats.streakNote')}</p>
      <PeriodComparison current={{ window: currentWindow, ms: activity.ms }} previous={comparison}
        elapsed={currentWindow.end < window.end} zone={zone} incomplete={incomplete} />
      <CumulativeChart current={{ window: currentWindow, days, activity }} members={members} unit={unit} zone={zone}
        resolution={resolution} previous={previousWindow && earlierActivity ? { window: previousWindow, days: earlierDays, activity: earlierActivity } : undefined} />
      <HourHeatmap hours={activity.hours} total={activity.ms} weekdays={consistency.weekdays} unit={unit} />
      <AnnualHeatmap window={window} zone={zone} now={clock} activity={activity} describeProject={describeProject} unit={unit} />
      <div className="study-insight-pair">
        <WeekdayChart weekdays={consistency.weekdays} unit={unit} />
        <SessionChart lengths={activity.lengths} unit={unit} />
      </div>
    </>}
  </section>
})
