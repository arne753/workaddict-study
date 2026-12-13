import { addDays, addMonths, addWeeks, differenceInCalendarDays, startOfDay, startOfMonth, startOfWeek } from '../../domain/zoned'
import { durationMs } from '../../domain/time'
import { overlapMs } from '../../domain/intervals'
import type { DateRange, TimeEntry, Workspace } from '../../domain/types'
export { allTimeRange, presetRange, RANGE_PRESETS, type RangePreset } from '../../domain/studyRange'

export const NO_PROJECT = '__none__'
export const NO_TAG = '__none__'

// ---- filtering ---------------------------------------------------------------

/** null = everything selected (no filtering on that dimension). */
export interface StatsFilters {
  members: string[] | null
  projects: string[] | null
  tags: string[] | null
}
export const NO_FILTERS: StatsFilters = { members: null, projects: null, tags: null }

/** Project key for grouping; deleted projects count as "no project". */
export function projectKey(e: TimeEntry, projectIds?: ReadonlySet<string>): string {
  return e.projectId && (!projectIds || projectIds.has(e.projectId)) ? e.projectId : NO_PROJECT
}

/** Tag keys of an entry, ignoring deleted tags; untagged entries get NO_TAG. */
export function tagKeys(e: TimeEntry, tagIds: Set<string>): string[] {
  const keys = e.tagIds.filter((id) => tagIds.has(id))
  return keys.length ? keys : [NO_TAG]
}

export function filterEntries(entries: TimeEntry[], f: StatsFilters, ws: Workspace): TimeEntry[] {
  const projectIds = new Set(ws.projects.map((p) => p.id))
  const tagIds = new Set(ws.tags.map((t) => t.id))
  return entries.filter(
    (e) =>
      (f.members === null || f.members.includes(e.login)) &&
      (f.projects === null || f.projects.includes(projectKey(e, projectIds))) &&
      (f.tags === null || tagKeys(e, tagIds).some((k) => f.tags!.includes(k))),
  )
}

// ---- summary -----------------------------------------------------------------

export interface Summary {
  totalMs: number
  count: number
  trackedDays: number
  avgPerDayMs: number
}

export function summarize(entries: TimeEntry[]): Summary {
  return displaySummary(activitySummary(entries))
}

function activitySummary(entries: TimeEntry[]) {
  let totalMs = 0
  const days = new Set<number>()
  for (const e of entries) {
    totalMs += durationMs(e.start, e.end)
    const end = Date.parse(e.end)
    for (let day = startOfDay(e.start); day.getTime() < end; day = addDays(day, 1)) {
      days.add(day.getTime())
    }
  }
  return { totalMs, count: entries.length, days }
}

function displaySummary(base: ReturnType<typeof activitySummary>, live?: ReturnType<typeof activitySummary>): Summary {
  const totalMs = base.totalMs + (live?.totalMs ?? 0)
  let trackedDays = base.days.size
  for (const day of live?.days ?? []) if (!base.days.has(day)) trackedDays++
  return { totalMs, count: base.count + (live?.count ?? 0), trackedDays,
    avgPerDayMs: trackedDays ? totalMs / trackedDays : 0 }
}

// ---- breakdowns --------------------------------------------------------------

export interface BreakdownRow {
  key: string
  label: string
  color?: string
  ms: number
  /** Share of the overall total, 0..1. */
  share: number
}

function breakdown(
  entries: TimeEntry[],
  keysOf: (e: TimeEntry) => string[],
  describe: (key: string) => { label: string; color?: string },
): BreakdownRow[] {
  const total = entries.reduce((s, e) => s + durationMs(e.start, e.end), 0)
  const sums = new Map<string, number>()
  for (const e of entries) {
    const ms = durationMs(e.start, e.end)
    for (const k of keysOf(e)) sums.set(k, (sums.get(k) ?? 0) + ms)
  }
  return [...sums]
    .map(([key, ms]) => ({ key, ms, share: total ? ms / total : 0, ...describe(key) }))
    .sort((a, b) => b.ms - a.ms || a.label.localeCompare(b.label))
}

export const NO_PROJECT_COLOR = '#9ca3af'

export function byProject(entries: TimeEntry[], ws: Workspace, noProjectLabel: string,
  historicalProject?: (id: string) => string) {
  const projects = new Map(ws.projects.map((p) => [p.id, p]))
  const ids = historicalProject ? undefined : new Set(projects.keys())
  return breakdown(
    entries,
    (e) => [projectKey(e, ids)],
    (k) => {
      const p = projects.get(k)
      return p ? { label: p.name, color: p.color } : {
        label: k === NO_PROJECT ? noProjectLabel : historicalProject?.(k) ?? noProjectLabel,
        color: NO_PROJECT_COLOR,
      }
    },
  )
}

export function byMember(entries: TimeEntry[]) {
  return breakdown(
    entries,
    (e) => [e.login],
    (k) => ({ label: k }),
  )
}

/** Each tag is credited the full duration of every entry carrying it. */
export function byTag(entries: TimeEntry[], ws: Workspace, noTagLabel: string) {
  const tags = new Map(ws.tags.map((t) => [t.id, t]))
  const ids = new Set(tags.keys())
  return breakdown(
    entries,
    (e) => tagKeys(e, ids),
    (k) => ({ label: tags.get(k)?.name ?? noTagLabel }),
  )
}

// ---- time buckets ------------------------------------------------------------

export type Granularity = 'day' | 'week' | 'month'

/** Daily bars up to 62 days, weekly bars up to 366 days, monthly bars beyond. */
export function granularityFor(range: DateRange): Granularity {
  const days = differenceInCalendarDays(range.to, range.from) + 1
  return days > 366 ? 'month' : days > 62 ? 'week' : 'day'
}

/**
 * How the bar chart labels its x-axis: `long` is the regular label ("Mon 5", "5.10.", "5 Oct"),
 * `short` the day of the month with the weekday initial below it. `step` labels every n-th bar.
 */
export interface AxisLabelPlan {
  format: 'long' | 'short'
  step: number
}

/** Approximate width of one label character at the 12 px axis font, and the gap between labels. */
const LABEL_CHAR_PX = 6.2
const LABEL_GAP_PX = 4

/**
 * Picks the axis labels for a plot area `plotWidth` px wide whose longest regular label has
 * `labelChars` characters. Up to 15 daily bars ("Last 14 days") every bar is labeled, shortened where long labels
 * don't fit; longer ranges are thinned at a regular step instead. An unknown width (not measured
 * yet) keeps every long label.
 */
export function axisLabelPlan(
  plotWidth: number | null,
  count: number,
  granularity: Granularity,
  labelChars: number,
): AxisLabelPlan {
  if (!plotWidth || plotWidth <= 0 || count <= 0) return { format: 'long', step: 1 }
  const perBar = plotWidth / count
  const needed = labelChars * LABEL_CHAR_PX + LABEL_GAP_PX
  if (perBar >= needed) return { format: 'long', step: 1 }
  if (granularity === 'day' && count <= 15) return { format: 'short', step: 1 }
  return { format: 'long', step: Math.ceil(needed / perBar) }
}

/** Whether bar `index` of `count` gets a label: every `step`-th from the first, and the last. */
export function isLabeledBar(index: number, count: number, step: number): boolean {
  const last = count - 1
  if (index === last) return true
  // Skip a regular label that would crowd the last one.
  return index % step === 0 && last - index >= step
}

export interface Bucket {
  start: Date
  totalMs: number
  /** Milliseconds per project key. */
  byProject: Record<string, number>
}

export function timeBuckets(
  entries: TimeEntry[],
  range: DateRange,
  ws: Workspace,
  granularity: Granularity = granularityFor(range),
  base?: Bucket[],
  retainHistorical = false,
): Bucket[] {
  const bucketStart = { day: startOfDay, week: startOfWeek, month: startOfMonth }[granularity]
  const step = (d: Date) =>
    granularity === 'day' ? addDays(d, 1) : granularity === 'week' ? addWeeks(d, 1) : addMonths(d, 1)
  const buckets = new Map<number, Bucket>()
  if (base) {
    for (const bucket of base) buckets.set(bucket.start.getTime(), {
      ...bucket, byProject: Object.assign(Object.create(null) as Record<string, number>, bucket.byProject),
    })
  } else {
    for (let date = bucketStart(range.from); date <= range.to; date = step(date)) {
      buckets.set(date.getTime(), { start: date, totalMs: 0, byProject: Object.create(null) as Record<string, number> })
    }
  }
  const ids = retainHistorical ? undefined : new Set(ws.projects.map((p) => p.id))
  const from = range.from.getTime()
  const until = range.to.getTime() + 1
  for (const e of entries) {
    const start = Math.max(Date.parse(e.start), from)
    const end = Math.min(Date.parse(e.end), until)
    if (!(end > start)) continue
    const project = projectKey(e, ids)
    for (let date = bucketStart(start); date.getTime() < end; date = step(date)) {
      const bucket = buckets.get(date.getTime())
      if (!bucket) continue
      const ms = overlapMs(start, end, date.getTime(), step(date).getTime())
      bucket.totalMs += ms
      bucket.byProject[project] = (bucket.byProject[project] ?? 0) + ms
    }
  }
  return [...buckets.values()]
}

export function finishedStats(entries: TimeEntry[], range: DateRange, workspace: Workspace, granularity: Granularity, noProject: string,
  historicalProject?: (id: string) => string) {
  const activity = activitySummary(entries)
  return { activity, summary: displaySummary(activity), projectRows: byProject(entries, workspace, noProject, historicalProject),
    memberRows: byMember(entries), buckets: timeBuckets(entries, range, workspace, granularity, undefined, Boolean(historicalProject)) }
}

export function withLiveStats(base: ReturnType<typeof finishedStats>, live: TimeEntry[], range: DateRange,
  workspace: Workspace, granularity: Granularity, noProject: string, historicalProject?: (id: string) => string) {
  if (!live.length) return base
  const summary = displaySummary(base.activity, activitySummary(live))
  const combine = (finished: BreakdownRow[], additions: BreakdownRow[]) => {
    const rows = new Map(finished.map((row) => [row.key, row]))
    for (const row of additions) rows.set(row.key, { ...row, ms: row.ms + (rows.get(row.key)?.ms ?? 0) })
    return [...rows.values()].map((row) => ({ ...row, share: summary.totalMs ? row.ms / summary.totalMs : 0 }))
      .sort((first, second) => second.ms - first.ms || first.label.localeCompare(second.label))
  }
  return { summary, projectRows: combine(base.projectRows, byProject(live, workspace, noProject, historicalProject)),
    memberRows: combine(base.memberRows, byMember(live)),
    buckets: timeBuckets(live, range, workspace, granularity, base.buckets, Boolean(historicalProject)) }
}
