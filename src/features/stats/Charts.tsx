import { format } from '../../domain/zoned'
import { forwardRef, useCallback, useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type XAxisTickContentProps,
} from 'recharts'
import { formatHM } from '../../domain/time'
import { useI18n } from '../../i18n'
import { axisLabelPlan, isLabeledBar, type BreakdownRow, type Bucket, type Granularity } from './stats'

const HOUR = 3_600_000
// Mid-gray axis colors stay readable on light, dark and the white PDF background.
const AXIS = '#8b93a0'
const GRID = 'rgba(139, 147, 160, 0.25)'
const MARGIN = { top: 8, right: 8, left: 0, bottom: 0 }
const Y_AXIS_WIDTH = 48
const AXIS_TICK = { fill: AXIS, fontSize: 12 }
const HOURS_TICK = (value: number) => `${value}h`
const AXIS_LINE = { stroke: GRID }
const TOOLTIP_CURSOR = { fill: GRID }
const TOOLTIP_STYLE = { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', fontSize: 13 }
const PIE_ITEM_STYLE = { color: 'var(--text)' }
const BAR_END: [number, number, number, number] = [3, 3, 0, 0]
const projectSeries = (id: string) => `project:${id}`


export const HoursBarChart = forwardRef<
  HTMLDivElement,
  { buckets: Bucket[]; projects: BreakdownRow[]; granularity: Granularity; zone: string }
>(function HoursBarChart({ buckets, projects, granularity, zone }, ref) {
  const { t, locale } = useI18n()
  const dateSignature = buckets.map(({ start }) => start.getTime()).join(',')
  const labels = useMemo(() => {
    const dates = dateSignature ? dateSignature.split(',').map(Number) : []
    return dates.map((date) => ({
      label:
        granularity === 'month'
          ? format(date, 'MMM yy', { locale }, zone)
          : granularity === 'week'
            ? format(date, 'd MMM', { locale }, zone)
            : dates.length <= 15
              ? format(date, 'EEE d', { locale }, zone)
              : format(date, 'd.M.', { locale }, zone),
      title:
        granularity === 'month'
          ? format(date, 'MMMM yyyy', { locale }, zone)
          : granularity === 'week'
            ? t('stats.week', { date: format(date, 'PP', { locale }, zone) })
            : format(date, 'EEEE, PP', { locale }, zone),
      day: format(date, 'd', { locale }, zone),
      weekday: format(date, 'EEEEE', { locale }, zone),
    }))
  }, [dateSignature, granularity, locale, t, zone])
  const data = useMemo(() => buckets.map(({ byProject }, index) => ({
    ...labels[index],
    ...Object.fromEntries(Object.entries(byProject).map(([id, ms]) => [projectSeries(id), ms / HOUR])),
  })), [buckets, labels])
  const names = useMemo(() => new Map(projects.map((p) => [projectSeries(p.key), p.label])), [projects])

  // Recharts would silently drop labels that don't fit, so we decide which bars get one.
  const [width, setWidth] = useState<number | null>(null)
  const plotWidth = width === null ? null : width - Y_AXIS_WIDTH - MARGIN.left - MARGIN.right
  const labelChars = Math.max(0, ...labels.map(({ label }) => label.length))
  const { format: labelFormat, step } = axisLabelPlan(plotWidth, labels.length, granularity, labelChars)
  const short = labelFormat === 'short'
  const renderTick = useCallback(({ x, y, index, payload }: XAxisTickContentProps) => {
    const date = labels[index]
    if (!date || !isLabeledBar(index, labels.length, step)) return <g />
    // On a thinned axis the bars are narrower than the label: end the last one at the plot edge.
    const atEnd = step > 1 && index === labels.length - 1 && plotWidth
    const tx = atEnd ? Number(x) + plotWidth / labels.length / 2 : x
    return (
      <text x={tx} y={y} textAnchor={atEnd ? 'end' : 'middle'} fill={AXIS} fontSize={short ? 11 : 12}>
        {short ? (
          <>
            <tspan x={x} dy="0.71em">
              {date.day}
            </tspan>
            <tspan x={x} dy="1.25em" opacity={0.75}>
              {date.weekday}
            </tspan>
          </>
        ) : (
          <tspan x={tx} dy="0.71em">
            {String(payload.value)}
          </tspan>
        )}
      </text>
    )
  }, [labels, plotWidth, short, step])

  return (
    <div className="chart-box" ref={ref}>
      <ResponsiveContainer width="100%" height="100%" onResize={(w) => setWidth(w)}>
        <BarChart data={data} margin={MARGIN} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis
            dataKey="label"
            tick={renderTick}
            tickLine={false}
            axisLine={AXIS_LINE}
            interval={0}
            height={short ? 38 : 30}
          />
          <YAxis
            width={Y_AXIS_WIDTH}
            tick={AXIS_TICK}
            tickLine={false}
            axisLine={false}
            allowDecimals={false}
            tickFormatter={HOURS_TICK}
          />
          <Tooltip
            cursor={TOOLTIP_CURSOR}
            labelFormatter={(_l, payload) =>
              (payload?.[0]?.payload as { title?: string } | undefined)?.title ?? ''
            }
            formatter={(v, key) => [formatHM(Number(v) * HOUR), names.get(String(key)) ?? String(key)]}
            contentStyle={TOOLTIP_STYLE}
          />
          {projects.map((p, i) => (
            <Bar
              key={p.key}
              dataKey={projectSeries(p.key)}
              stackId="h"
              fill={p.color}
              isAnimationActive={false}
              radius={i === projects.length - 1 ? BAR_END : undefined}
              maxBarSize={42}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
})

export const ProjectShareChart = forwardRef<HTMLDivElement, { projects: BreakdownRow[] }>(
  function ProjectShareChart({ projects }, ref) {
    const data = projects.map((p) => ({ name: p.label, value: p.ms / HOUR, fill: p.color }))
    return (
      <div className="chart-box" ref={ref}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              innerRadius="64%"
              outerRadius="86%"
              paddingAngle={data.length > 1 ? 2 : 0}
              stroke="none"
              isAnimationActive={false}
            />
            <Tooltip
              formatter={(v, name) => [formatHM(Number(v) * HOUR), String(name)]}
              contentStyle={TOOLTIP_STYLE}
              itemStyle={PIE_ITEM_STYLE}
            />
          </PieChart>
        </ResponsiveContainer>
      </div>
    )
  },
)
