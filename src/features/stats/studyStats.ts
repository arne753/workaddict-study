import {
  combineStudy, inStudyScope, measureStudy, scopedStudySessions, sessionMeasures, studyConsistency,
  studyDays, studySnapshot, studyTimers, studyTotal, studyWindow,
  type StudyActivity, type StudyDay, type StudyScope, type StudySession, type StudyWindow,
} from '../../domain/studyAnalytics'
import { comparableStudyWindows } from '../../domain/studyComparisons'
import type { StudyPeriod } from '../../domain/studyRange'
import type { DateRange, Project, RunningTimer, TimeEntry } from '../../domain/types'
import { startOfDay } from '../../domain/zoned'

export interface StatsAnalyticsInput {
  entries: readonly TimeEntry[]
  timers: readonly RunningTimer[]
  range: DateRange
  scope: StudyScope
  projects: readonly Project[]
  clock: number
  zone: string
}

export const statsMinute = (clock: number) => Math.floor(clock / 60_000) * 60_000
export const STUDY_DURATION_BINS = ['< 15 min', '15–30 min', '30–60 min', '1–2 h', '2–3 h', '3–4 h', '4+ h']

export function selectedTimers(snapshot: ReturnType<typeof studySnapshot>, timers: readonly RunningTimer[], scope: StudyScope, until: number) {
  return studyTimers(snapshot, timers, until).filter((session) => inStudyScope(session, scope))
}

export function statisticsSources({ entries, timers, scope, clock }: StatsAnalyticsInput, window: StudyWindow) {
  const snapshot = studySnapshot(entries)
  return { selected: scopedStudySessions(snapshot, scope), live: selectedTimers(snapshot, timers, scope, Math.min(clock, window.end)) }
}

export function measureStatistics(sources: { selected: readonly StudySession[]; live: readonly StudySession[] },
  window: StudyWindow, days: readonly StudyDay[], zone: string, asOf?: number, hourly = true) {
  const base = measureStudy(sources.selected, window, days, zone, { asOf, hourly })
  return sources.live.length ? combineStudy(base, measureStudy(sources.live, window, days, zone, { hourly })) : base
}

export function projectStatistics(activity: StudyActivity) {
  return [...activity.projects].map(([id, record]) => {
    const { average, median } = sessionMeasures(record.lengths)
    return { id, total: record.ms, share: activity.ms ? record.ms / activity.ms : 0,
      sessions: record.count, averageSession: average, medianSession: median,
      studyDays: record.days.size, lastStudied: record.last, hasCompleted: record.lengths.length > 0 }
  })
}

export function studyHighlights(activity: StudyActivity, days: readonly StudyDay[]) {
  let bestProject: string | null = null
  let projectTime = 0
  for (const [id, project] of activity.projects) {
    if (id !== null && (project.ms > projectTime || (project.ms === projectTime && bestProject !== null && id < bestProject))) {
      bestProject = id
      projectTime = project.ms
    }
  }
  let busiest: number | null = null
  let dayTime = 0
  for (const day of days) {
    const duration = activity.days.get(day.start)?.ms ?? 0
    if (duration > dayTime) { busiest = day.start; dayTime = duration }
  }
  return { bestProject, projectTime, busiest, dayTime }
}

export function statisticsInsights(input: StatsAnalyticsInput, period: StudyPeriod['preset']) {
  const { range, clock, zone } = input
  const window = studyWindow(range)
  const sources = statisticsSources(input, window)
  const { current: currentWindow, previous } = comparableStudyWindows(window, period, clock, zone)
  const days = studyDays(currentWindow, zone)
  const activity = measureStatistics(sources, currentWindow, days, zone, clock)
  const previousWindow = previous[0]
  const earlierDays = previousWindow ? studyDays(previousWindow, zone) : []
  const earlierActivity = previousWindow ? measureStatistics(sources, previousWindow, earlierDays, zone, undefined, false) : undefined
  const comparison = previous.map((prior, index) => ({ window: prior,
    ms: index === 0 && earlierActivity ? earlierActivity.ms : studyTotal(sources.selected, prior) + studyTotal(sources.live, prior),
  }))
  const today = startOfDay(clock, zone).getTime()
  return { window, currentWindow, days, activity, previousWindow, earlierDays, earlierActivity, comparison,
    consistency: studyConsistency(days, activity, clock), completed: sessionMeasures(activity.lengths),
    best: studyHighlights(activity, days), containsToday: window.start <= today && window.end > today }
}
