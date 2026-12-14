import { describe, expect, it } from 'vitest'
import { rangeFromDateKeys } from './intervals'
import {
  combineStudy, HOUR_MS, inStudyScope, measureStudy, sessionMeasures, studyConsistency, studyDays,
  studyHistogram, studySnapshot, studyTimers, studyWindow,
} from './studyAnalytics'
import { comparableStudyWindows, cumulativeStudy } from './studyComparisons'
import type { TimeEntry } from './types'

const minute = HOUR_MS / 60
const utc = 'UTC'
const brussels = 'Europe/Brussels'

function entry(id: string, start: string, end: string, login = 'student', projectId: string | null = 'physics'): TimeEntry {
  return { id, login, start, end, projectId, description: '', tagIds: [], createdAt: start, updatedAt: end }
}

function windowFor(from: string, to: string, zone = utc) {
  return studyWindow(rangeFromDateKeys(from, to, zone)!)
}

describe('shared study measurements', () => {
  it('uses zero-length completed records to suppress stale timers without counting a session', () => {
    const instant = '2026-10-25T01:00:00Z'
    const zero = entry('zero', instant, instant)
    const snapshot = studySnapshot([zero])
    expect(snapshot.sessions).toHaveLength(0)
    expect(studyTimers(snapshot, [zero], Date.parse(instant) + minute)).toEqual([])
    expect(studySnapshot([zero, entry(zero.id, instant, '2026-10-25T01:30:00Z')]).sessions).toHaveLength(1)
  })

  it('conserves local hourly time and counts overnight and clipped sessions once', () => {
    const window = windowFor('2026-07-06', '2026-07-07')
    const days = studyDays(window, utc)
    const entries = [
      entry('hourly', '2026-07-06T09:30:00Z', '2026-07-06T11:15:00Z'),
      entry('overnight', '2026-07-06T23:30:00Z', '2026-07-07T01:00:00Z'),
      entry('from', '2026-07-05T23:55:00Z', '2026-07-06T00:10:00Z'),
      entry('until', '2026-07-07T23:55:00Z', '2026-07-08T01:00:00Z'),
      entry('invalid', 'bad', '2026-07-07T00:00:00Z'),
      entry('reversed', '2026-07-07T04:00:00Z', '2026-07-07T03:00:00Z'),
    ]
    const activity = measureStudy(studySnapshot(entries).sessions, window, days, utc)
    expect(activity.count).toBe(4)
    expect(activity.lengths).toEqual([105, 90, 10, 5].map((length) => length * minute))
    expect(activity.hours.slice(9, 12)).toEqual([30, 60, 15].map((length) => length * minute))
    expect(activity.hours[24]).toBe(HOUR_MS)
    expect(activity.hours.reduce((sum, duration) => sum + duration, 0)).toBe(activity.ms)
    expect(activity.days.get(days[0]!.start)).toMatchObject({ ms: 145 * minute, count: 3 })
    expect(activity.projects.get('physics')).toMatchObject({ ms: 210 * minute, last: window.end - 1 })
  })

  it.each([
    ['Europe/Brussels', '2026-03-29', 23, 0, 1],
    ['Europe/Brussels', '2026-10-25', 25, 2, 1],
    ['Australia/Lord_Howe', '2026-04-05', 24.5, 1, 1.5],
    ['Australia/Lord_Howe', '2026-10-04', 23.5, 0.5, 1],
  ])('allocates skipped and repeated local hours in %s on %s', (zone, date, total, second, first) => {
    const window = windowFor(date, date, zone)
    const days = studyDays(window, zone)
    const entries = [entry('all-day', new Date(window.start).toISOString(), new Date(window.end).toISOString())]
    const activity = measureStudy(studySnapshot(entries).sessions, window, days, zone)
    expect(activity.ms).toBe(total * HOUR_MS)
    expect(activity.hours[6 * 24 + 1]).toBe(first * HOUR_MS)
    expect(activity.hours[6 * 24 + 2]).toBe(second * HOUR_MS)
    expect(activity.hours.reduce((sum, duration) => sum + duration, 0)).toBe(activity.ms)
  })

  it('isolates scoped projects (including removed and unassigned), people and live reconciliation', () => {
    const start = '2026-07-06T09:00:00Z'
    const end = '2026-07-06T11:00:00Z'
    const window = windowFor('2026-07-06', '2026-07-06')
    const days = studyDays(window, utc)
    const done = entry('same', start, end, 'student', 'removed')
    const other = entry('same', start, end, 'other', null)
    const active = entry('active', start, end, 'student', null)
    const pending = entry('pending', start, end)
    const history = studySnapshot([done, other, done])
    const scope = { members: new Set(['student']), projects: new Set(['removed', null]) }
    const base = measureStudy(history.sessions.filter((item) => inStudyScope(item, scope)), window, days, utc)
    const live = studyTimers(history, [done, active, active, pending], Date.parse(end))
    const report = combineStudy(base, measureStudy(live, window, days, utc))
    expect(live).toHaveLength(1)
    expect(base.ms).toBe(2 * HOUR_MS)
    expect(report.ms).toBe(4 * HOUR_MS)
    expect(report.count).toBe(2)
    expect(report.lengths).toEqual([2 * HOUR_MS])
    expect([...report.projects.keys()]).toEqual(['removed', null])
    expect([...report.members.keys()]).toEqual(['student'])
    expect(inStudyScope(done, { projects: new Set() })).toBe(false)
  })

  it('keeps prospective entries available for reporting without giving future achievements', () => {
    const window = windowFor('2028-02-28', '2028-03-02')
    const days = studyDays(window, utc)
    const now = Date.parse('2028-03-01T04:00:00Z')
    const entries = [
      entry('first', '2028-02-28T09:00:00Z', '2028-02-28T10:00:00Z'),
      entry('leap', '2028-02-29T09:00:00Z', '2028-02-29T10:00:00Z'),
      entry('future', '2028-03-02T09:00:00Z', '2028-03-02T10:00:00Z'),
    ]
    const sessions = studySnapshot(entries).sessions
    expect(days.map((day) => day.key)).toEqual(['2028-02-28', '2028-02-29', '2028-03-01', '2028-03-02'])
    expect(measureStudy(sessions, window, days, utc, { asOf: now })).toMatchObject({ ms: 3 * HOUR_MS, lengths: [HOUR_MS, HOUR_MS] })
    const elapsed = measureStudy(sessions, { ...window, end: now }, days, utc, { asOf: now })
    const consistency = studyConsistency(days, elapsed, now)
    expect(consistency).toMatchObject({ active: 2, eligible: 3, missed: 0, longest: 2, ending: 2, ms: 2 * HOUR_MS })
    expect(consistency.weekdays[3]?.eligible).toBe(0)
    expect(studyConsistency(days, elapsed, now + 24 * HOUR_MS)).toMatchObject({ missed: 1, ending: 0 })
  })

  it('puts exact thresholds in non-overlapping buckets and returns defined medians for empty, odd and even sets', () => {
    const lengths = [14, 15, 30, 60, 120, 180, 240].map((value) => value * minute)
    expect(studyHistogram(lengths)).toEqual(lengths.map((ms) => ({ ms, count: 1 })))
    expect(sessionMeasures([])).toEqual({ average: 0, median: 0, longest: 0 })
    expect(sessionMeasures([30, 10, 20]).median).toBe(20)
    expect(sessionMeasures([30, 10, 20, 50]).median).toBe(25)
  })
})

describe('comparable and cumulative periods', () => {
  it('matches local wall time across spring DST and overnight windows', () => {
    const week = windowFor('2026-03-30', '2026-04-05', brussels)
    const now = Date.parse('2026-04-01T13:15:20.111Z')
    const periods = comparableStudyWindows(week, 'thisWeek', now, brussels)
    expect(periods.current.end).toBe(now)
    expect(new Date(periods.previous[0]!.end).toISOString()).toBe('2026-03-25T14:15:20.111Z')
    expect(periods.previous).toHaveLength(4)
    expect(comparableStudyWindows(week, 'allTime', now, brussels).previous).toEqual([])
  })

  it('keeps elapsed comparisons monotonic through repeated and skipped clock hours', () => {
    const priorCutoff = (window: ReturnType<typeof windowFor>, instant: string) =>
      new Date(comparableStudyWindows(window, 'thisWeek', Date.parse(instant), brussels).previous[0]!.end).toISOString()
    const autumn = windowFor('2026-10-19', '2026-10-25', brussels)
    expect(priorCutoff(autumn, '2026-10-25T00:59:59Z')).toBe('2026-10-18T00:59:59.000Z')
    expect(priorCutoff(autumn, '2026-10-25T01:00:00Z')).toBe('2026-10-18T01:00:00.000Z')
    expect(priorCutoff(autumn, '2026-10-25T22:59:59Z')).toBe('2026-10-18T22:00:00.000Z')
    const spring = windowFor('2026-03-23', '2026-03-29', brussels)
    expect(priorCutoff(spring, '2026-03-29T00:59:59Z')).toBe('2026-03-22T00:59:59.000Z')
    expect(priorCutoff(spring, '2026-03-29T01:00:00Z')).toBe('2026-03-22T01:00:00.000Z')
  })

  it('clamps a longer current month and keeps a custom preceding window adjacent and equal in local day count', () => {
    const march = windowFor('2026-03-01', '2026-03-31')
    const now = Date.parse('2026-03-31T12:00:00Z')
    expect(comparableStudyWindows(march, 'thisMonth', now, utc).previous[0]).toEqual(windowFor('2026-02-01', '2026-02-28'))
    const custom = windowFor('2026-03-02', '2026-03-04')
    expect(comparableStudyWindows(custom, 'custom', now, utc).previous[0]).toEqual(windowFor('2026-02-27', '2026-03-01'))
  })

  it('accumulates exact person-hours and per-member lines without padding the future', () => {
    const full = windowFor('2026-07-05', '2026-07-11')
    const window = { ...full, end: Date.parse('2026-07-06T12:00:00Z') }
    const entries = [entry('overnight', '2026-07-05T23:00:00Z', '2026-07-06T01:00:00Z'),
      entry('parallel', '2026-07-06T00:00:00Z', '2026-07-06T01:00:00Z', 'other')]
    const days = studyDays(window, utc)
    const activity = measureStudy(studySnapshot(entries).sessions, window, days, utc)
    const lines = cumulativeStudy(window, days, activity, 'day', utc, ['student', 'other'])
    expect(lines.map(({ total }) => total)).toEqual([HOUR_MS, 3 * HOUR_MS])
    expect(lines[1]).toMatchObject({ end: window.end, members: [2 * HOUR_MS, HOUR_MS] })
  })
})
