import { Suspense, useCallback, useMemo, useRef, useState } from 'react'
import { lazyWithReload } from '../../app/lazyPage'
import { EmptyState, Spinner } from '../../components/bits'
import { FilterPicker } from '../../components/Pickers'
import { StudyRangePicker } from '../../components/StudyRangePicker'
import { useToast } from '../../components/Toasts'
import { formatHM } from '../../domain/time'
import { memberName } from '../../domain/displayName'
import { EMPTY_WORKSPACE, type RunningTimer, type TimeEntry } from '../../domain/types'
import { clipEntries, runningEntries } from '../../domain/intervals'
import { inStudyScope, type StudyScope } from '../../domain/studyAnalytics'
import type { StudyPeriod } from '../../domain/studyRange'
import { useI18n } from '../../i18n'
import { getTimeFormat } from '../../timeFormat'
import { isStorageError } from '../../storage'
import { useZone } from '../../timeZone'
import { useSessionData } from '../auth/AuthContext'
import { useAllEntries, useLookups, useTimers } from '../data/hooks'
import { useStudyRange } from '../data/useStudyRange'
import { useNow } from '../tracker/useNow'
import { StudyGroupFilter } from '../workgroups/StudyGroupFilter'
import { loadWriter, type ExportFormat } from '../export/formats'
import { statsMinute, type StatsAnalyticsInput } from './studyStats'
import { HoursBarChart, ProjectShareChart } from './Charts'
import { ExportMenu } from './ExportMenu'
import {
  finishedStats,
  granularityFor,
  NO_PROJECT,
  NO_PROJECT_COLOR,
  withLiveStats,
  type BreakdownRow,
  type Granularity,
  type StatsFilters,
} from './stats'
import { pruneFilters, useStatsState } from './statsState'
import { HelpButton } from '../help/Term'

const AdvancedStats = lazyWithReload(() => import('./AdvancedStats'))
const ProjectBreakdown = lazyWithReload<StatsAnalyticsInput>(async () => ({ default: (await import('./AdvancedStats')).ProjectBreakdown }))
const NO_ENTRIES: TimeEntry[] = []
const NO_TIMERS: RunningTimer[] = []

function BreakdownTable({ title, rows, note }: { title: string; rows: BreakdownRow[]; note?: string }) {
  const { t } = useI18n()
  return (
    <section className="card">
      <div className="card-head">
        <h2>{title}</h2>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>{t('exports.name')}</th>
              <th className="num">{t('stats.hours')}</th>
              <th className="num">{t('stats.share')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>
                  <span className="row" style={{ gap: 7 }}>
                    {r.color && <span className="dot" style={{ background: r.color }} />}
                    {r.label}
                  </span>
                </td>
                <td className="num">{formatHM(r.ms)}</td>
                <td className="num bar-cell">
                  <div className="row" style={{ justifyContent: 'flex-end' }}>
                    <span className="num">{Math.round(r.share * 100)} %</span>
                    <div className="share-bar" style={{ width: 60 }}>
                      <span style={{ width: `${r.share * 100}%`, background: r.color }} />
                    </div>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {note && <p className="small muted" style={{ padding: '4px 16px 14px' }}>{note}</p>}
    </section>
  )
}

export default function StatsPage() {
  const { t, locale } = useI18n()
  const displayZone = useZone()
  const toast = useToast()
  const { adapter } = useSessionData()
  const lookups = useLookups()
  const ws = lookups.workspace ?? EMPTY_WORKSPACE
  const zone = ws.timeZone ?? displayZone
  const legacyProjectIds = useMemo(() => lookups.workspace
    ? lookups.workspace.projects.map(({ id }) => id) : undefined, [lookups.workspace])
  const [state, setState] = useStatsState(legacyProjectIds)
  const { preset, custom } = state
  const period = useMemo<StudyPeriod>(() => preset === 'custom' ? { preset, custom } : { preset }, [preset, custom])
  const setPeriod = useCallback((choice: StudyPeriod) => setState((previous) => ({ ...previous, ...choice })), [setState])
  const setFilters = (filters: StatsFilters) => setState((s) => ({ ...s, filters }))
  const [exporting, setExporting] = useState<ExportFormat | null>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const shareRef = useRef<HTMLDivElement>(null)

  const [group, setGroup] = useState('')
  const [resolution, setResolution] = useState<Granularity>()
  const query = useAllEntries()
  const entries = query.data ?? NO_ENTRIES
  const timerQuery = useTimers()
  const timers = timerQuery.data ?? NO_TIMERS
  const clock = useNow(true, 5_000)
  const { range, today, completed } = useStudyRange(period, clock, zone, query.data, timers)
  const finished = useMemo(() => clipEntries(entries, range), [entries, range])
  const activeClock = timers.length ? Math.min(clock, range.to.getTime() + 1) : 0
  const active = useMemo(() => timers.length ? clipEntries(runningEntries(timers, completed, activeClock), range) : NO_ENTRIES,
    [timers, completed, activeClock, range])
  const groups = ws.study?.groups ?? []
  const selectedGroup = groups.find((item) => item.id === group)
  const groupMembers = selectedGroup?.members
  const memberLogins = useMemo(() => [...new Set([
    ...lookups.members.map(({ login }) => login),
    ...entries.map(({ login }) => login),
    ...timers.map(({ login }) => login),
  ])].sort(), [lookups.members, entries, timers])
  const memberOptions = useMemo(() => memberLogins.map((login) => ({ id: login, label: memberName(lookups.member(login)) })),
    [memberLogins, lookups])
  const noProject = t('common.noProject')
  const historicalProject = useCallback((id: string) => t('advancedStats.historicalProject', { id }), [t])
  const projectOptions = useMemo(() => {
    const options = new Map(ws.projects.map((project) => [project.id,
      { id: project.id, label: project.name, color: project.color }]))
    for (const list of [entries, timers]) {
      for (const { projectId } of list) {
        if (projectId && !options.has(projectId)) options.set(projectId,
          { id: projectId, label: historicalProject(projectId), color: NO_PROJECT_COLOR })
      }
    }
    options.set(NO_PROJECT, { id: NO_PROJECT, label: noProject, color: NO_PROJECT_COLOR })
    return [...options.values()]
  }, [ws.projects, entries, timers, noProject, historicalProject])
  // Ignore any legacy tag filter and drop stale member/project selections after loading.
  const loaded = lookups.workspace !== undefined && lookups.membersLoaded && query.data !== undefined
  const filters = useMemo(
    () =>
      loaded
        ? pruneFilters({ ...state.filters, tags: null }, {
            members: memberLogins,
            projects: projectOptions.map(({ id }) => id),
            tags: [],
          })
        : { ...state.filters, tags: null },
    [loaded, state.filters, memberLogins, projectOptions],
  )

  const selectedMembers = useMemo(() => memberLogins.filter((login) =>
    (filters.members === null || filters.members.includes(login)) && (!groupMembers || groupMembers.includes(login))),
  [memberLogins, filters.members, groupMembers])
  const scope = useMemo<StudyScope>(() => ({
    members: filters.members === null && !groupMembers ? undefined : new Set(selectedMembers),
    projects: filters.projects === null ? undefined : new Set(filters.projects.map((id) => id === NO_PROJECT ? null : id)),
  }), [filters.members, groupMembers, selectedMembers, filters.projects])
  const selected = useCallback((items: TimeEntry[]) => scope.members || scope.projects
    ? items.filter((entry) => inStudyScope(entry, scope)) : items, [scope])
  const historical = useMemo(() => selected(finished), [selected, finished])
  const live = useMemo(() => selected(active), [selected, active])
  const count = historical.length + live.length
  const granularity = resolution ?? granularityFor(range, zone)
  const baseline = useMemo(() => finishedStats(historical, range, ws, granularity, noProject, historicalProject),
    [historical, range, ws, granularity, noProject, historicalProject])
  const { summary, projectRows, memberRows, buckets } = useMemo(() => withLiveStats(baseline, live, range, ws, granularity,
    noProject, historicalProject), [baseline, live, range, ws, granularity, noProject, historicalProject])
  const analytics = { entries, timers, range, zone, scope, projects: ws.projects }
  const incomplete = query.isError || timerQuery.isError || timerQuery.data === undefined || !lookups.workspace || Boolean(lookups.error) ||
    adapter.dataProblems().some(({ path }) => path === 'workspace.json' || path.startsWith('entries/') || path.startsWith('timers/'))
  const timerAccessDenied = isStorageError(timerQuery.error) && ['auth', 'forbidden', 'notFound', 'publicRepo'].includes(timerQuery.error.kind)
  const exportDisabled = count === 0 || !loaded || query.isError || Boolean(lookups.error) || timerAccessDenied

  const filtersText = () => {
    const part = (label: string, value: string[] | null, opts: { id: string; label: string }[]) =>
      `${label}: ${
        value === null
          ? t('exports.allData')
          : value.map((v) => opts.find((o) => o.id === v)?.label ?? v).join(', ') || t('common.none')
      }`
    return [
      part(t('stats.members'), filters.members, memberOptions),
      part(t('stats.projects'), filters.projects, projectOptions),
      selectedGroup && `${t('study.group')}: ${selectedGroup.name}`,
    ].filter(Boolean).join(' · ')
  }

  const runExport = async (format: ExportFormat) => {
    if (exportDisabled) return
    setExporting(format)
    try {
      const { buildStudyReport } = await import('../export/studyReport')
      const report = buildStudyReport({
        analytics: { ...analytics, clock }, historical, live, summary, members: memberRows, projects: projectRows,
        buckets, period: preset, resolution: granularity, selectedMembers, incomplete, includeInsights: format !== 'csv',
        personName: (login) => memberName(lookups.member(login)),
        filtersText: filtersText(),
        charts: {}, t, locale, timeFormat: getTimeFormat(),
      })
      if (format === 'pdf') {
        const { chartToPng } = await import('../export/report')
        const [bars, share] = await Promise.all([chartToPng(barRef.current), chartToPng(shareRef.current)])
        report.charts = { bars, share }
      }
      await (await loadWriter(format))(report)
    } catch (e) {
      console.error(e)
      toast.error(t('stats.exportFailed'))
    } finally {
      setExporting(null)
    }
  }

  return (
    <>
      <div className="page-head">
        <div className="row wrap">
          <h1 data-tour="stats">{t('stats.title')}</h1>
          <span className="small muted page-context">{t('stats.reportingZone', { zone })}</span>
        </div>
        <span className="head-with-help" data-tour="export">
          <ExportMenu exporting={exporting} disabled={exportDisabled} onExport={runExport} />
          <HelpButton topic="export" />
        </span>
      </div>

      <section className="card filters stats-filters">
        <StudyRangePicker buttonId="stats-range" value={period} range={range} today={today} zone={zone} onChange={setPeriod} />
        <StudyGroupFilter groups={groups} value={group} onChange={setGroup} />
        <FilterPicker
          label={t('stats.members')}
          options={memberOptions}
          value={filters.members}
          onChange={(members) => setFilters({ ...filters, members })}
        />
        <FilterPicker
          label={t('stats.projects')}
          options={projectOptions}
          value={filters.projects}
          onChange={(projects) => setFilters({ ...filters, projects })}
        />
        <button type="button" className="btn btn-sm" disabled={query.isFetching}
          onClick={() => void query.refetch()}>{t('stats.refresh')}</button>
      </section>

      {query.isError && <p role="alert" className="small muted">{t('stats.refreshError')}</p>}
      {query.isPending ? (
        <Spinner label={t('common.loading')} />
      ) : count === 0 ? (
        <div className="card">
          <EmptyState
            icon="chart"
            title={t('stats.empty')}
            hint={t('stats.emptyHint')}
            action={{
              label: t('stats.emptyAction'),
              onClick: () => document.getElementById('stats-range')?.focus(),
            }}
          />
        </div>
      ) : (
        <>
          <div className="card kpis">
            <div className="kpi">
              <span className="label">{t('stats.total')}</span>
              <div className="value">{formatHM(summary.totalMs)}</div>
            </div>
            <div className="kpi">
              <span className="label">{t('stats.entryCount')}</span>
              <div className="value">{summary.count}</div>
            </div>
            <div className="kpi">
              <span className="label">{t('stats.avgPerDay')}</span>
              <div className="value">{formatHM(summary.avgPerDayMs)}</div>
            </div>
          </div>

          <div className="chart-grid">
            <section className="card chart-card">
              <div className="row wrap">
                <h2>{t('stats.chartHours')}</h2>
                <label className="field calendar-chart-resolution">
                  <span>{t('study.resolution')}</span>
                  <select className="input" value={granularity} onChange={(event) => setResolution(event.target.value as Granularity)}>
                    {(['day', 'week', 'month'] as const).map((value) => <option key={value} value={value}>{t(`study.${value}`)}</option>)}
                  </select>
                </label>
              </div>
              <HoursBarChart ref={barRef} buckets={buckets} projects={projectRows} granularity={granularity} zone={zone} />
            </section>
            <section className="card chart-card project-share">
              <h2 id="project-share-title">{t('stats.chartShare')}</h2>
              <ProjectShareChart ref={shareRef} projects={projectRows} />
              <ul className="project-share-legend" role="list" aria-labelledby="project-share-title" tabIndex={0}>
                {projectRows.map((project) => (
                  <li key={project.key}>
                    <span className="dot" style={{ background: project.color }} aria-hidden="true" />
                    <span>{project.label}</span>
                    <span className="num">{formatHM(project.ms)}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <div className="stats-breakdowns">
            <Suspense fallback={<BreakdownTable title={t('stats.byProject')} rows={projectRows} />}>
              <ProjectBreakdown {...analytics} clock={clock} />
            </Suspense>
            <BreakdownTable title={t('stats.byMember')} rows={memberRows} />
          </div>
        </>
      )}
      {query.data && (
        <Suspense fallback={<Spinner label={t('common.loading')} />}>
          <AdvancedStats {...analytics} clock={statsMinute(clock)} period={preset}
            resolution={granularity} members={selectedMembers} incomplete={incomplete} />
        </Suspense>
      )}
    </>
  )
}
