import { describe, expect, it } from 'vitest'
import { entryBounds, parseStudyPeriod, periodForDates, rangeKeys, studyRange, type RangePreset } from './studyRange'
import { dashboardPeriodKey } from '../features/data/useStudyRange'

const zone = 'Europe/Brussels'
const clock = new Date('2027-01-03T23:15:00Z')

describe('shared study ranges', () => {
  it.each<[RangePreset, string, string]>([
    ['today', '2027-01-04', '2027-01-04'],
    ['yesterday', '2027-01-03', '2027-01-03'],
    ['thisWeek', '2027-01-04', '2027-01-10'],
    ['lastWeek', '2026-12-28', '2027-01-03'],
    ['lastTwoWeeks', '2026-12-22', '2027-01-04'],
    ['thisMonth', '2027-01-01', '2027-01-31'],
    ['lastMonth', '2026-12-01', '2026-12-31'],
    ['thisYear', '2027-01-01', '2027-12-31'],
    ['lastYear', '2026-01-01', '2026-12-31'],
    ['allTime', '2027-01-04', '2027-01-04'],
  ])('resolves %s in the reporting zone', (preset, from, to) => {
    expect(rangeKeys(studyRange({ preset }, clock, zone), zone)).toEqual({ from, to })
  })

  it('includes future saved sessions in All time and excludes the next empty day at midnight', () => {
    const bounds = entryBounds([
      { start: '2026-02-02T03:00:00Z', end: '2026-02-02T04:30:00Z' },
      { start: '2027-02-01T22:30:00Z', end: '2027-02-01T23:00:00Z' },
    ])
    expect(rangeKeys(studyRange({ preset: 'allTime' }, clock, zone, bounds), zone)).toEqual({ from: '2026-02-02', to: '2027-02-01' })
  })

  it('keeps All time valid when a record contains a malformed or reversed timestamp', () => {
    const valid = { start: '2024-02-03T03:00:00Z', end: '2024-02-03T04:30:00Z' }
    const entries = [{ start: 'invalid', end: valid.end },
      { start: valid.start, end: 'invalid' }, { start: valid.end, end: valid.start }, valid]
    expect(rangeKeys(studyRange({ preset: 'allTime' }, clock, zone, entryBounds(entries)), zone))
      .toEqual({ from: '2024-02-03', to: '2027-01-04' })
  })

  it('keeps date keys inclusive and preserves the 23/25 hour DST days', () => {
    for (const [day, hours] of [['2026-03-29', 23], ['2026-10-25', 25]] as const) {
      const range = studyRange({ preset: 'custom', custom: { from: day, to: day } }, clock, zone)
      expect(range.to.getTime() + 1 - range.from.getTime()).toBe(hours * 3_600_000)
    }
  })

  it('recognizes calendar picks that match presets and persists relative periods as preset names', () => {
    const choice = periodForDates({ from: '2026-12-28', to: '2027-01-03' }, clock, zone)
    expect(choice).toEqual({ preset: 'lastWeek' })
    const restored = parseStudyPeriod(JSON.stringify(choice))
    expect(rangeKeys(studyRange(restored, new Date('2027-01-11T12:00Z'), zone), zone)).toEqual({ from: '2027-01-04', to: '2027-01-10' })
    const custom = periodForDates({ from: '2026-12-30', to: '2027-01-02' }, clock, zone)
    expect(parseStudyPeriod(JSON.stringify(custom))).toEqual(custom)
    expect(parseStudyPeriod('{"preset":"custom","custom":{"from":"2026-02-30","to":"2026-03-01"}}')).toEqual({ preset: 'today' })
  })

  it('isolates remembered Dashboard periods by login, repository and branch without including the token', () => {
    const session = { mode: 'github', repo: 'example/study', branch: 'main', token: 'test-secret' } as const
    const key = dashboardPeriodKey(session, 'alice')
    expect(key).not.toContain(session.token)
    expect(dashboardPeriodKey(session, 'alice')).toBe(dashboardPeriodKey({ ...session, token: 'other' }, 'Alice'))
    expect(new Set([key, dashboardPeriodKey(session, 'bob'), dashboardPeriodKey({ ...session, repo: 'owner/other' }, 'alice'),
      dashboardPeriodKey({ ...session, branch: 'test' }, 'alice'), dashboardPeriodKey({ mode: 'demo' }, 'alice')]).size).toBe(5)
  })
})
