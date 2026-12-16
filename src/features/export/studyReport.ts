import { HOUR_MS, studyDays, studyHistogram, studyWindow } from '../../domain/studyAnalytics'
import { cumulativeStudy } from '../../domain/studyComparisons'
import type { StudyPeriod } from '../../domain/studyRange'
import { durationMs } from '../../domain/time'
import type { TimeEntry } from '../../domain/types'
import { format } from '../../domain/zoned'
import { measureStatistics, projectStatistics, statisticsInsights, statisticsSources, statsMinute,
  STUDY_DURATION_BINS, type StatsAnalyticsInput } from '../stats/studyStats'
import type { BreakdownRow, Bucket, Granularity } from '../stats/stats'
import { reportTitle, type Cell, type CellKind, type Report, type Sheet, type SheetColumn } from './report'

interface StudyReportInput extends Pick<Report, 't' | 'locale' | 'timeFormat' | 'filtersText' | 'charts' | 'summary'> {
  analytics: StatsAnalyticsInput
  historical: readonly TimeEntry[]
  live: readonly TimeEntry[]
  period: StudyPeriod['preset']
  resolution: Granularity
  buckets: readonly Bucket[]
  projects: readonly BreakdownRow[]
  members: BreakdownRow[]
  selectedMembers: readonly string[]
  personName: (login: string) => string
  incomplete: boolean
  includeInsights: boolean
}

const column = (header: string, kind: CellKind = 'text', width = 24, wrap = false): SheetColumn => ({ header, kind, width, wrap })
const hours = (ms: number): Cell => ({ kind: 'hours', value: ms / HOUR_MS })
const percent = (ratio: number): Cell => ({ kind: 'percent', value: ratio })
const date = (instant: number): Cell => ({ kind: 'date', value: new Date(instant) })

export function buildStudyReport(input: StudyReportInput): Report {
  const { t, analytics, historical, live, locale, resolution, personName, incomplete, projects, members } = input
  const { range, zone, clock } = analytics
  const report: Report = { range, zone, timeFormat: input.timeFormat, t, locale, filtersText: input.filtersText,
    summary: input.summary, charts: input.charts, projects: [...projects], members, entries: [], tags: [] }
  const names = new Map(analytics.projects.map(({ id, name }) => [id, name]))
  const projectName = (id: string | null) => id === null ? t('common.noProject') : names.get(id) ?? t('advancedStats.historicalProject', { id })
  const timestamp = (key: 'start' | 'end') => column(t(`exports.${key}`), 'datetime', 24)
  const time = (label = t('exports.hours')) => column(label, 'hours', 23, true)
  const label = (name = t('exports.name')) => column(name, 'text', 34, true)
  const measure = t(`exports.resolution_${resolution}`)
  const studySheets: Sheet[] = [
    { name: t('exports.summary'), title: reportTitle(report), header: false,
      columns: [label(), { ...column(t('exports.value'), 'text', 76, true), alignStart: true }],
      rows: [
        [t('exports.filtersLabel'), input.filtersText],
        [t('exports.zone'), zone],
        [t('study.resolution'), measure],
        [t('stats.total'), hours(input.summary.totalMs)],
        [t('stats.entryCount'), input.summary.count],
        [t('stats.avgPerDay'), hours(input.summary.avgPerDayMs)],
        [t('exports.asOf'), { kind: 'datetime', value: new Date(clock) }],
        ...(incomplete ? [[t('exports.note'), t('advancedStats.incomplete')]] : []),
      ] },
    { name: t('exports.entries'),
      columns: [timestamp('start'), timestamp('end'), label(t('stats.member')), column(t('exports.login'), 'text', 20),
        label(t('stats.project')), column(t('exports.sessionStatus'), 'text', 18), column(t('stats.description'), 'text', 58, true),
        time(), column(`${t('exports.start')} (UTC)`, 'text', 28), column(`${t('exports.end')} (UTC)`, 'text', 28),
        ...(!input.includeInsights && incomplete ? [column(t('exports.note'), 'text', 40, true)] : [])],
      rows: [...historical.map((entry) => ({ entry, active: false })), ...live.map((entry) => ({ entry, active: true }))]
        .sort((first, second) => first.entry.start.localeCompare(second.entry.start))
        .map(({ entry, active }) => [new Date(entry.start), new Date(entry.end), personName(entry.login), entry.login,
          projectName(entry.projectId), t(active ? 'exports.runningSession' : 'exports.completedSession'), entry.description,
          durationMs(entry.start, entry.end) / HOUR_MS, entry.start, entry.end,
          ...(!input.includeInsights && incomplete ? [t('advancedStats.incomplete')] : [])]) },
  ]
  report.studySheets = studySheets
  if (!input.includeInsights) return report

  const window = studyWindow(range)
  const projectActivity = measureStatistics(statisticsSources(analytics, window), window, studyDays(window, zone), zone, statsMinute(clock), false)
  const projectRows = projectStatistics(projectActivity).sort((first, second) => second.total - first.total ||
    projectName(first.id).localeCompare(projectName(second.id), locale.code))
  const { activity, currentWindow, days, comparison, previousWindow, earlierDays, earlierActivity, consistency,
    completed, best, containsToday } = statisticsInsights({ ...analytics, clock: statsMinute(clock) }, input.period)
  const duration = (key: string) => time(`${t(`advancedStats.${key}`)} (${t('exports.hours')})`)
  const count = (key: string) => column(t(`advancedStats.${key}`), 'number', 16, true)
  const weekdays = consistency.weekdays.map((_, index) => format(Date.UTC(2024, 0, index + 1), 'EEEE', { locale }, 'UTC'))
  const mean = (ms: number, size: number): Cell => size ? ms / size / HOUR_MS : ''
  const metric = (key: string, value: Cell, detail: Cell = ''): Cell[] => [t(`advancedStats.${key}`), value, detail]
  const series = (frame: typeof currentWindow, calendar: typeof days, totals: typeof activity, period: string): Cell[][] =>
    cumulativeStudy(frame, calendar, totals, resolution, zone).map(({ start, end, total }) => [period, date(start), date(end - 1), total / HOUR_MS])
  studySheets.push(
    { name: t('stats.byProject'), columns: [label(t('stats.project')), time(), column(t('stats.share'), 'percent', 12), count('sessions'),
      duration('averageSession'), duration('medianSession'), count('studyDays'), column(t('advancedStats.lastStudied'), 'date', 20)],
    rows: projectRows.map((row) => [projectName(row.id), row.total / HOUR_MS, row.share, row.sessions,
      row.hasCompleted ? row.averageSession / HOUR_MS : '', row.hasCompleted ? row.medianSession / HOUR_MS : '', row.studyDays,
      row.lastStudied === null ? '' : new Date(row.lastStudied)]) },
    { name: t('stats.byMember'), columns: [label(t('stats.member')), column(t('exports.login'), 'text', 24), time(), column(t('stats.share'), 'percent', 12)],
      rows: members.map(({ key, ms, share }) => [personName(key), key, ms / HOUR_MS, share]) },
    { name: t('exports.trend'), columns: [column(t('stats.date'), 'date', 18), time(), ...projects.map((row) => time(row.label))],
      rows: input.buckets.map(({ start, totalMs, byProject }) => [start, totalMs / HOUR_MS,
        ...projects.map(({ key }) => (byProject[key] ?? 0) / HOUR_MS)]), omitFromPdf: true },
    { name: t('advancedStats.title'), columns: [label(), { ...column(t('exports.value'), 'text', 28, true), alignStart: true }, column(t('exports.detail'), 'text', 36, true)],
      rows: [
        [t('exports.note'), t('advancedStats.scopeNote')],
        [t('stats.total'), hours(activity.ms)],
        metric('averageSession', activity.lengths.length ? hours(completed.average) : ''),
        metric('medianSession', activity.lengths.length ? hours(completed.median) : ''),
        metric('longestSession', activity.lengths.length ? hours(completed.longest) : ''),
        metric('studyDays', consistency.active), metric('missedDays', consistency.missed),
        metric('studyDayShare', consistency.eligible ? percent(consistency.active / consistency.eligible) : ''),
        metric('averageActiveDay', consistency.active ? hours(activity.ms / consistency.active) : ''),
        metric(containsToday ? 'currentStreak' : 'endingStreak', consistency.ending), metric('longestStreak', consistency.longest),
        metric('topProject', best.bestProject === null ? '' : projectName(best.bestProject), best.bestProject === null ? '' : hours(best.projectTime)),
        metric('busiestDay', best.busiest === null ? '' : date(best.busiest), best.busiest === null ? '' : hours(best.dayTime)),
        ...(input.selectedMembers.length > 1 ? [metric('averageMember', hours(activity.ms / input.selectedMembers.length))] : []),
      ] },
    { name: t('exports.comparison'), columns: [label(t('exports.rangeLabel')), timestamp('start'), column(t('exports.endExclusive'), 'datetime', 26), time(),
      column(t('exports.change'), 'hours', 20), column(t('exports.relativeChange'), 'percent', 20)],
    rows: [{ window: currentWindow, ms: activity.ms }, ...comparison].filter(({ window }) => window.start < window.end).map(({ window, ms }, index) => {
      const prior = incomplete ? undefined : comparison[index]?.ms
      return [t(index ? 'advancedStats.previousPeriod' : 'advancedStats.currentPeriod'), new Date(window.start), new Date(window.end), ms / HOUR_MS,
        prior === undefined ? '' : (ms - prior) / HOUR_MS, prior ? (ms - prior) / prior : '']
    }) },
    { name: t('advancedStats.cumulative'), columns: [label(t('exports.rangeLabel')), column(t('exports.start'), 'date', 15), column(t('exports.end'), 'date', 15), time()],
      rows: [...series(currentWindow, days, activity, t('advancedStats.currentPeriod')),
        ...(previousWindow && earlierActivity ? series(previousWindow, earlierDays, earlierActivity, t('advancedStats.previousPeriod')) : [])], omitFromPdf: true },
    { name: t('exports.weekdays'), columns: [label(), time(), time(t('advancedStats.heatmapAverage')), count('studyDays'), column(t('exports.eligibleDays'), 'number', 19)],
      rows: consistency.weekdays.map(({ eligible, active, ms }, index) => [weekdays[index]!, ms / HOUR_MS, mean(ms, eligible), active, eligible]) },
    { name: t('exports.hoursOfWeek'), columns: [column(t('exports.localHour'), 'text', 16), ...weekdays.map(time)],
      rows: Array.from({ length: 24 }, (_, hour) => [`${String(hour).padStart(2, '0')}:00`, ...weekdays.map((_, weekday) =>
        (activity.hours[weekday * 24 + hour] ?? 0) / HOUR_MS)]), omitFromPdf: true },
    { name: t('exports.daily'), columns: [column(t('stats.date'), 'date', 16), time(), count('sessions')],
      rows: days.map(({ start }) => [new Date(start), (activity.days.get(start)?.ms ?? 0) / HOUR_MS, activity.days.get(start)?.count ?? 0]), omitFromPdf: true },
    { name: t('exports.histogram'), columns: [label(t('stats.duration')), count('sessions'), time(), column(t('stats.share'), 'percent', 12)],
      rows: studyHistogram(activity.lengths).map(({ ms, count }, index) => [STUDY_DURATION_BINS[index]!, count, ms / HOUR_MS,
        activity.lengths.length ? count / activity.lengths.length : 0]) },
  )
  return report
}
