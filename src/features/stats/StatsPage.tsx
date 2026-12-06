import { format } from '../../domain/zoned'
import { useCallback, useMemo, useRef, useState } from 'react'
import { EmptyState, MemberLabel, ProjectChip, Spinner } from '../../components/bits'
import { FilterPicker } from '../../components/Pickers'
import { StudyRangePicker } from '../../components/StudyRangePicker'
import { useToast } from '../../components/Toasts'
import { durationMs, formatHM } from '../../domain/time'
import { EMPTY_WORKSPACE, type TimeEntry } from '../../domain/types'
import { clipEntries, runningEntries } from '../../domain/intervals'
import type { StudyPeriod } from '../../domain/studyRange'
import { useI18n } from '../../i18n'
import { getTimeFormat } from '../../timeFormat'
import { useZone } from '../../timeZone'
import { useAllEntries, useLookups, useTimers } from '../data/hooks'
import { useStudyRange } from '../data/useStudyRange'
import { useNow } from '../tracker/useNow'
import { StudyGroupFilter } from '../workgroups/StudyGroupFilter'
import { loadWriter, type ExportFormat } from '../export/formats'
import { HoursBarChart, ProjectShareChart } from './Charts'
import { ExportMenu } from './ExportMenu'
import {
  filterEntries,
  finishedStats,
  granularityFor,
  NO_PROJECT,
  withLiveStats,
  type BreakdownRow,
  type Granularity,
  type StatsFilters,
} from './stats'
import { pruneFilters, useStatsState } from './statsState'
import { HelpButton } from '../help/Term'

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

type SortKey = 'date' | 'member' | 'project' | 'description' | 'duration'
const PAGE = 200

function DetailTable({ entries, live }: { entries: TimeEntry[]; live: TimeEntry[] }) {
  const { t, locale } = useI18n()
  const { project, member } = useLookups()
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'date', desc: true })
  const [limit, setLimit] = useState(PAGE)

  const compare = useCallback((first: TimeEntry, second: TimeEntry) => {
    const value = (e: TimeEntry): string | number => {
      switch (sort.key) {
        case 'date':
          return e.start
        case 'member':
          return e.login
        case 'project':
          return project(e.projectId)?.name ?? ''
        case 'description':
          return e.description.toLocaleLowerCase()
        case 'duration':
          return durationMs(e.start, e.end)
      }
    }
    const firstValue = value(first)
    const secondValue = value(second)
    const order = firstValue < secondValue ? -1 : firstValue > secondValue ? 1 : 0
    return sort.desc ? -order : order
  }, [sort, project])
  const sorted = useMemo(() => [...entries].sort(compare), [entries, compare])
  const count = sorted.length + live.length
  const visible = useMemo(() => {
    if (!live.length) return sorted.slice(0, limit)
    const recent = [...live].sort(compare)
    const merged: TimeEntry[] = []
    let historyIndex = 0, liveIndex = 0
    while (merged.length < Math.min(limit, count)) {
      const historical = sorted[historyIndex]
      const running = recent[liveIndex]
      if (historical && (!running || compare(historical, running) <= 0)) {
        merged.push(historical)
        historyIndex++
      } else if (running) {
        merged.push(running)
        liveIndex++
      }
    }
    return merged
  }, [live, sorted, compare, count, limit])

  const header = (key: SortKey, label: string, num = false) => (
    <th className={num ? 'num' : undefined} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button
        onClick={() =>
          // First click sorts descending, the next ascending.
          setSort((s) => ({ key, desc: s.key === key ? !s.desc : true }))
        }
      >
        {label}
        {sort.key === key ? (sort.desc ? ' ↓' : ' ↑') : ''}
      </button>
    </th>
  )

  return (
    <section className="card">
      <div className="card-head">
        <h2>{t('stats.details')}</h2>
        <span className="muted small">{count}</span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              {header('date', t('stats.date'))}
              {header('member', t('stats.member'))}
              {header('project', t('stats.project'))}
              {header('description', t('stats.description'))}
              {header('duration', t('stats.duration'), true)}
            </tr>
          </thead>
          <tbody>
            {visible.map((e) => (
              <tr key={e.id}>
                <td className="num" style={{ whiteSpace: 'nowrap' }}>
                  {format(new Date(e.start), 'P p', { locale })}
                </td>
                <td>
                  <MemberLabel member={member(e.login)} />
                </td>
                <td>
                  <ProjectChip project={project(e.projectId)} />
                </td>
                <td className={e.description ? undefined : 'faint'}>
                  {e.description || t('common.noDescription')}
                </td>
                <td className="num">{formatHM(durationMs(e.start, e.end))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {count > limit && (
        <div className="center" style={{ padding: 12 }}>
          <button className="btn btn-ghost" onClick={() => setLimit(Infinity)}>
            {t('common.all')} ({count})
          </button>
        </div>
      )}
    </section>
  )
}

export default function StatsPage() {
  const { t, locale } = useI18n()
  const zone = useZone()
  const toast = useToast()
  const lookups = useLookups()
  const ws = lookups.workspace ?? EMPTY_WORKSPACE
  const [state, setState] = useStatsState()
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
  const timers = useTimers().data
  const clock = useNow(true, 5_000)
  const { range, today, completed } = useStudyRange(period, clock, zone, query.data, timers)
  const finished = useMemo(() => clipEntries(query.data ?? [], range), [query.data, range])
  const activeClock = timers?.length ? Math.min(clock, range.to.getTime() + 1) : 0
  const active = useMemo(() => timers?.length ? clipEntries(runningEntries(timers, completed, activeClock), range) : [],
    [timers, completed, activeClock, range])
  const groups = ws.study?.groups ?? []
  const selectedGroup = groups.find((item) => item.id === group)
  const groupMembers = selectedGroup?.members
  const memberLogins = useMemo(() => [...new Set([
    ...lookups.members.map(({ login }) => login),
    ...(query.data ?? []).map(({ login }) => login),
  ])].sort(), [lookups.members, query.data])
  const memberOptions = memberLogins.map((login) => ({ id: login, label: login }))
  const projectOptions = [
    ...ws.projects.map((p) => ({ id: p.id, label: p.name, color: p.color })),
    { id: NO_PROJECT, label: t('common.noProject'), color: '#9ca3af' },
  ]
  // Ignore any legacy tag filter and drop stale member/project selections after loading.
  const loaded = lookups.workspace !== undefined && lookups.members.length > 0
  const filters = useMemo(
    () =>
      loaded
        ? pruneFilters({ ...state.filters, tags: null }, {
            members: memberLogins,
            projects: [...ws.projects.map((p) => p.id), NO_PROJECT],
            tags: [],
          })
        : { ...state.filters, tags: null },
    [loaded, state.filters, memberLogins, ws],
  )

  const selected = useCallback((entries: TimeEntry[]) => filterEntries(
    groupMembers ? entries.filter((entry) => groupMembers.includes(entry.login)) : entries, filters, ws,
  ), [filters, ws, groupMembers])
  const historical = useMemo(() => selected(finished), [selected, finished])
  const live = useMemo(() => selected(active), [selected, active])
  const count = historical.length + live.length
  const granularity = resolution ?? granularityFor(range)
  const noProject = t('common.noProject')
  const baseline = useMemo(() => finishedStats(historical, range, ws, granularity, noProject),
    [historical, range, ws, granularity, noProject])
  const { summary, projectRows, memberRows, buckets } = useMemo(() => withLiveStats(baseline, live, range, ws, granularity, noProject),
    [baseline, live, range, ws, granularity, noProject])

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
    setExporting(format)
    try {
      const { buildReport, chartToPng } = await import('../export/report')
      const charts =
        format === 'pdf'
          ? { bars: await chartToPng(barRef.current), share: await chartToPng(shareRef.current) }
          : {}
      const report = buildReport({
        entries: [...historical, ...live],
        ws,
        range,
        filtersText: filtersText(),
        charts,
        t,
        locale,
        timeFormat: getTimeFormat(),
      })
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
        <h1 data-tour="stats">{t('stats.title')}</h1>
        <span className="head-with-help" data-tour="export">
          <ExportMenu exporting={exporting} disabled={count === 0} onExport={runExport} />
          <HelpButton topic="export" />
        </span>
      </div>

      <section className="card filters">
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
          <div className="kpis">
            <div className="card kpi">
              <span className="label">{t('stats.total')}</span>
              <div className="value">{formatHM(summary.totalMs)}</div>
            </div>
            <div className="card kpi">
              <span className="label">{t('stats.entryCount')}</span>
              <div className="value">{summary.count}</div>
            </div>
            <div className="card kpi">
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
              <HoursBarChart ref={barRef} buckets={buckets} projects={projectRows} granularity={granularity} />
            </section>
            <section className="card chart-card">
              <h2>{t('stats.chartShare')}</h2>
              <ProjectShareChart ref={shareRef} projects={projectRows} />
            </section>
          </div>

          <div className="breakdowns">
            <BreakdownTable title={t('stats.byProject')} rows={projectRows} />
            <BreakdownTable title={t('stats.byMember')} rows={memberRows} />
          </div>

          <DetailTable entries={historical} live={live} />
        </>
      )}
    </>
  )
}
