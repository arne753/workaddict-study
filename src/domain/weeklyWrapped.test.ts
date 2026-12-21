import { describe, expect, it } from 'vitest'
import { HOUR_MS, measureStudy, studyDays, studySnapshot } from './studyAnalytics'
import { WRAPPED_AWARDS, weeklyWrapped, weeklyWrappedAwards, wrappedRhythm, type WeeklyWrapped } from './weeklyWrapped'
import { completedStudyWeek, nextStudyWeekRelease, publishedStudyWeek } from './wrappedWeek'
import type { TimeEntry } from './types'

const UTC = 'UTC'
const BRUSSELS = 'Europe/Brussels'
const NOW = Date.parse('2026-12-14T13:00:00Z')
const ANCHOR = '2026-11-16T00:00:00Z'

function study(login: string, start: string, hours: number, projectId: string | null = 'physics', id = `${login}/${start}`): TimeEntry {
  const end = new Date(Date.parse(start) + hours * HOUR_MS).toISOString()
  return { login, start, end, projectId, id, description: '', tagIds: [], createdAt: start, updatedAt: end }
}

const december = (day: number, hour: number) => new Date(Date.UTC(2026, 11, day, hour)).toISOString()

const archive = [study('archive-only', ANCHOR, .5), study('grind', '2026-11-23T09:00:00Z', 6),
  study('grind', '2026-11-30T10:00:00Z', 10), study('grind', december(7, 5), 7), study('grind', december(10, 20), 2),
  study('grind', december(12, 8), 2), study('night', december(12, 20), 4, 'night-project'),
  study('night', december(8, 11), 0.25, null), ...Array.from({ length: 7 }, (_, index) => study('varied', december(index + 7, 10), 1,
    ['physics', 'chemistry', 'math', 'signals'][index % 4]!)),
  ...Array.from({ length: 7 }, (_, index) => study('steady', december(index + 7, 15), .5, 'history')),
  ...Array.from({ length: 12 }, (_, index) => study('seconds', december(7, 11), 1 / 3600, `noise-${index}`, `noise-${index}`)),
]


function recap(overrides: Partial<Parameters<typeof weeklyWrapped>[0]> = {}) {
  return weeklyWrapped({ entries: archive, timers: [], login: 'grind', now: NOW, zone: UTC,
    week: completedStudyWeek(NOW, UTC), verified: true, ...overrides })
}

const winner = (result: WeeklyWrapped, id: WeeklyWrapped['awards'][number]['id']) =>
  result.awards.find((award) => award.id === id)?.winner

describe('completed workspace weeks', () => {
  it('ends the reporting week at local midnight and uses the ISO week-year', () => {
    expect(completedStudyWeek(Date.parse('2026-12-13T22:59:59.999Z'), BRUSSELS).key).toBe('2026-11-30')
    const result = completedStudyWeek(Date.parse('2026-12-13T23:00:00.000Z'), BRUSSELS)
    expect(result).toMatchObject({ key: '2026-12-07', number: 50, year: 2026 })
    expect(new Date(result.end).toISOString()).toBe('2026-12-13T23:00:00.000Z')
    expect(completedStudyWeek(Date.parse('2021-01-04T00:00:00Z'), UTC)).toMatchObject({ key: '2020-12-28', number: 53, year: 2020 })
    expect(completedStudyWeek(Date.parse('2028-03-06T00:00:00Z'), UTC)).toMatchObject({ key: '2028-02-28', number: 9 })
  })

  it.each([
    ['2026-12-14T06:00:00Z', '2026-12-07'],
    ['2026-03-30T05:00:00Z', '2026-03-23'],
    ['2026-10-26T06:00:00Z', '2026-10-19'],
    ['2021-01-04T06:00:00Z', '2020-12-28'],
  ])('publishes the finished week precisely at the workspace release instant %s', (instant, expectedWeek) => {
    const release = Date.parse(instant)
    expect(nextStudyWeekRelease(release - 1, BRUSSELS)).toBe(release)
    expect(nextStudyWeekRelease(release, BRUSSELS)).toBeGreaterThan(release)
    const previous = publishedStudyWeek(release - 1, BRUSSELS)
    const published = publishedStudyWeek(release, BRUSSELS)
    expect(published.key).toBe(expectedWeek)
    expect(published.start).toBe(previous.end)
    expect(publishedStudyWeek(release, BRUSSELS, 1)).toEqual(previous)
    expect(completedStudyWeek(release - 1, BRUSSELS)).toEqual(published)
    expect(recap({ now: release - 1, week: published, zone: BRUSSELS })).toMatchObject({
      availability: 'unavailable', awards: [], personal: { ms: 0 },
    })
  })

  it('clips completed and active contributions at a DST-short week, and marks unreconciled activity', () => {
    const now = Date.parse('2026-03-30T05:15:00Z')
    const week = completedStudyWeek(now, BRUSSELS)
    expect(week.end - week.start).toBe(167 * HOUR_MS)
    const entries = [study('earlier', '2026-03-15T23:00:00Z', 1), study('grind', '2026-03-29T00:00:00Z', 3),
      study('grind', '2026-03-29T21:30:00Z', 2, 'physics', 'finished')]
    const timer = study('grind', '2026-03-29T21:30:00Z', 1, 'physics', 'live')
    const result = recap({ entries, week, zone: BRUSSELS, now, timers: [timer, entries[2]!] })
    expect(result.availability).toBe('provisional')
    expect(result.personal).toMatchObject({ ms: 4 * HOUR_MS, sessions: 3, activeDays: 1 })
    expect(result.personal.rhythm.hours[2]).toBe(0)
    expect(result.awards).toEqual([])
  })

  it('verifies the W51 publication from sparse saved history while a new-week timer is running', () => {
    const now = Date.parse('2026-12-21T06:00:00Z')
    const week = publishedStudyWeek(now, BRUSSELS)
    const entry = study('grind', '2026-12-16T08:00:00Z', 3)
    const newWeek = study('grind', '2026-12-20T23:00:00Z', 3)
    const crossing = study('grind', '2026-12-20T22:59:00Z', 3)
    const input = { entries: [entry], timers: [newWeek], week, zone: BRUSSELS, now }
    expect(recap(input)).toMatchObject({ availability: 'ready', personal: { ms: 3 * HOUR_MS, rank: { rank: 1 } } })
    expect(recap({ ...input, timers: [newWeek, crossing] }).availability).toBe('provisional')
    expect(recap({ ...input, verified: false }).availability).toBe('provisional')
  })

  it('excludes future activity and refuses to generate an unavailable recap', () => {
    const entry = study('grind', '2026-12-14T19:00:00Z', 12, 'future')
    const entries = [...archive, entry]
    expect(recap({ entries }).personal.ms).toBe(11 * HOUR_MS)
    const future = completedStudyWeek(Date.parse('2026-12-21T00:00:00Z'), UTC)
    expect(recap({ entries, week: future })).toMatchObject({ availability: 'unavailable', personal: { ms: 0 }, awards: [] })
    expect(recap({ week: completedStudyWeek(NOW, UTC, 12) }).availability).toBe('unavailable')
  })
})

describe('personal and team recaps', () => {
  it('uses the same exact activity for personal time, past-week change, rhythms, records and team person-hours', () => {
    const { availability, personal, team } = recap()
    expect(availability).toBe('ready')
    expect(personal).toMatchObject({ ms: 11 * HOUR_MS, previous: 10 * HOUR_MS, sessions: 3, activeDays: 3,
      projects: [{ id: 'physics', ms: 11 * HOUR_MS }] })
    expect(personal.rhythm).toMatchObject({ weekend: 2 * HOUR_MS, weekdays: 9 * HOUR_MS, peakHour: 8 })
    expect(Object.values(personal.rhythm.parts).reduce((sum, duration) => sum + duration, 0)).toBe(personal.ms)
    expect(personal.records).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'weekly', current: 11 * HOUR_MS, previous: 10 * HOUR_MS, status: 'new' }),
      expect.objectContaining({ id: 'days', status: 'new' }), expect.objectContaining({ id: 'daily', status: 'prior' }),
      expect.objectContaining({ id: 'project', projectId: 'physics', status: 'new' }),
    ]))
    expect(team.ms).toBe(25.75 * HOUR_MS + 12_000)
    expect(team.members).toBe(5)
  })

  it('uses shared workspace positions and tied nearest rivals', () => {
    const start = december(7, 11)
    const entries = [study('archive-only', ANCHOR, .5), study('grind', '2026-11-30T11:00:00Z', 4),
      study('grind', start, 4), study('steady', start, 4), study('varied', start, 4), study('fourth', start, 1)]
    const result = recap({ entries })
    expect(result.team.ranking.map(({ rank }) => rank)).toEqual([1, 1, 1, 4])
    expect(result.personal.rank?.rank).toBe(1)
    expect(result.personal.priorRank?.rank).toBe(1)
    expect(result.personal.gap).toBe(0)
    expect(result.personal.rivals.map(({ login }) => login)).toEqual(['steady', 'varied'])
    expect(result.personal.records.find(({ id }) => id === 'weekly')?.status).toBe('tied')
    expect(recap().personal.progression).toHaveLength(2)
  })

  it('compares overall positions against each week’s actual workspace participants', () => {
    const earlier = '2026-11-23T12:00:00Z'
    const previous = '2026-11-30T12:00:00Z'
    const current = december(7, 12)
    const entries = [study('archive-only', ANCHOR, .5), study('grind', earlier, 3), study('steady', earlier, 5),
      study('varied', earlier, 2), study('grind', previous, 2), study('steady', previous, 6), study('new-student', previous, 1),
      study('grind', current, 6), study('steady', current, 4), study('varied', current, 7)]
    const result = recap({ entries })
    const first = Date.parse('2026-11-23T00:00:00Z')
    const second = Date.parse('2026-11-30T00:00:00Z')
    expect(result.personal.rank?.rank).toBe(2)
    expect(result.personal.priorRank?.rank).toBe(2)
    expect(result.team.ranking.map(({ login }) => login)).toEqual(['varied', 'grind', 'steady'])
    expect(result.personal.progression).toEqual([
      { start: first, rank: 2, participants: 3 }, { start: second, rank: 2, participants: 3 },
    ])
    const missedWeek = recap({ entries: entries.filter(({ login, start }) => login !== 'grind' || start !== previous) })
    expect(missedWeek.personal.priorRank).toBeNull()
    expect(missedWeek.personal.progression).toHaveLength(1)
    const provisional = recap({ entries, verified: false })
    expect(provisional.personal).toMatchObject({ priorRank: null, progression: [] })
  })

  it('handles empty, incomplete and corrected history without freezing old totals', () => {
    expect(recap({ entries: [] })).toMatchObject({ availability: 'empty', awards: [], personal: { rank: null } })
    expect(recap({ verified: false })).toMatchObject({ availability: 'provisional', awards: [], personal: { records: [], rivals: [] } })
    const corrected = archive.filter((item) => item.start !== december(7, 5))
    expect(recap({ entries: corrected }).personal.ms).toBe(4 * HOUR_MS)
    expect(recap().personal.ms).toBe(11 * HOUR_MS)
  })

  it('reports observed rhythms even for one completed session', () => {
    const week = completedStudyWeek(NOW, UTC)
    const days = studyDays(week, UTC)
    const small = measureStudy(studySnapshot([study('one', december(7, 5), 1)]).sessions, week, days, UTC)
    const clock = wrappedRhythm(small, days)
    expect(clock.parts.morning).toBe(HOUR_MS)
    expect(clock.peakHour).toBe(5)
  })
})

describe('weekly awards', () => {
  it('uses verified admission dates for Comeback from the December 21 publication', () => {
    const now = Date.parse('2026-12-21T06:00:00Z')
    const week = publishedStudyWeek(now, BRUSSELS)
    const entries = [...archive,
      study('new-member', december(17, 7), 12), study('new-member', december(4, 9), 2),
      study('exact-start', december(17, 8), 11),
      study('unknown', december(17, 9), 10), study('unknown', december(4, 9), 3),
      study('departed', december(17, 6), 13),
      study('returning', december(17, 10), 8), study('returning', december(4, 10), 2),
      study('returning', december(10, 10), 3), study('zero-week', december(17, 10), 6)]
    const eligibleMembers = new Set(['new-member', 'exact-start', 'unknown', 'returning', 'zero-week'])
    const activeSince = (start: number) => [{ start, end: Infinity }]
    const memberships = new Map([
      ['new-member', [{ start: Date.parse(ANCHOR), end: week.start }, ...activeSince(week.start + 1)]],
      ['exact-start', activeSince(week.start)], ['departed', activeSince(week.start - 1)],
      ['returning', activeSince(Date.parse(ANCHOR))], ['zero-week', activeSince(week.start - 1)],
    ])
    const input = { entries, now, zone: BRUSSELS, week, eligibleMembers, memberships }
    expect(winner(recap(input), 'comeback')).toEqual({ login: 'zero-week', score: 6 * HOUR_MS, actual: 6 * HOUR_MS, previous: 0 })
    expect(winner(recap({ ...input, eligibleMembers: new Set([...eligibleMembers].filter((login) => login !== 'zero-week')) }), 'comeback'))
      .toEqual({ login: 'returning', score: 5 * HOUR_MS, actual: 8 * HOUR_MS, previous: 3 * HOUR_MS })
    const afterBreak = entries.filter(({ login, start }) => login !== 'returning' || start !== december(10, 10))
    expect(winner(recap({ ...input, entries: afterBreak }), 'comeback'))
      .toEqual({ login: 'returning', score: 8 * HOUR_MS, actual: 8 * HOUR_MS, previous: 0 })
    expect(winner(recap({ ...input, memberships: undefined }), 'comeback')).toBeUndefined()
  })

  it('keeps the existing Comeback tie-break for returning members with equal increases', () => {
    const now = Date.parse('2026-12-21T06:00:00Z')
    const week = publishedStudyWeek(now, BRUSSELS)
    const eligibleMembers = new Set(['time', 'alpha', 'zeta'])
    const memberships = new Map([...eligibleMembers].map((login) => [login, [{ start: Date.parse(ANCHOR), end: Infinity }]]))
    const entries = [...archive, study('time', december(17, 11), 4), study('time', december(10, 11), 1),
      study('zeta', december(17, 11), 3), study('alpha', december(17, 11), 3)]
    const input = { entries, now, zone: BRUSSELS, week, eligibleMembers, memberships }
    expect(winner(recap(input), 'comeback')?.login).toBe('time')
    expect(winner(recap({ ...input, entries: entries.filter(({ login }) => login !== 'time').reverse() }), 'comeback')?.login).toBe('alpha')
  })

  it('preserves the original 12 awards in older published editions', () => {
    const result = recap()
    expect(WRAPPED_AWARDS).toHaveLength(14)
    expect(result.awards.map(({ id, winner }) => [id, winner.login])).toEqual([
      ['grinder', 'grind'], ['comeback', 'varied'], ['peakDay', 'grind'], ['earlyBird', 'grind'],
      ['nightOwl', 'night'], ['recordBreaker', 'grind'], ['weekendWarrior', 'night'], ['marathon', 'grind'],
      ['podiumKing', 'varied'], ['runnerUp', 'varied'], ['specialist', 'grind'],
    ])
    expect(winner(result, 'comeback')).toMatchObject({ previous: 0, actual: 7 * HOUR_MS })
    expect(winner(result, 'weekendWarrior')?.score).toBe(4 * HOUR_MS)
    expect(winner(result, 'podiumKing')?.score).toBe(4)
    expect(winner(result, 'runnerUp')).toMatchObject({ score: 2, actual: 7 * HOUR_MS })
    expect(result.personal.awards).toEqual(['grinder', 'peakDay', 'earlyBird', 'recordBreaker', 'marathon', 'specialist'])
    expect(weeklyWrappedAwards({ entries: archive, timers: [], now: NOW, zone: UTC,
      week: completedStudyWeek(NOW, UTC), verified: true })).toBe(result.awards)
  })
  it('first awards De Babbelaar at 07:00 local on December 21, from the same saved description sources', () => {
    const now = Date.parse('2026-12-21T06:00:00Z')
    const written = { ...study('writer', december(15, 11), 1), description: '  Hi 🌟  ' }
    const entries = [...archive, { ...study('archive-only', december(10, 11), 2), description: 'old description' },
      written, written, { ...study('writer', december(16, 11), 1), description: ' test\n' },
      { ...study('reader', december(16, 11), 4, 'very-long-project-name'), description: '   ' },
      { ...study('reader', december(20, 22), 1), description: 'completed at next week’s midnight' }]
    const at = (time: number) => recap({ now: time, zone: BRUSSELS, week: publishedStudyWeek(time, BRUSSELS), entries })
    expect(winner(at(now - 1), 'babbelaar')).toBeUndefined()
    expect(winner(at(now), 'babbelaar')).toEqual({ login: 'writer', score: 2 })
    expect(winner(recap({ now, zone: BRUSSELS, week: publishedStudyWeek(now, BRUSSELS, 1), entries }), 'babbelaar')).toBeUndefined()
    expect(winner(recap({ now, zone: BRUSSELS, week: publishedStudyWeek(now, BRUSSELS), entries: [...archive, study('quiet', december(16, 11), 1)] }), 'babbelaar')).toBeUndefined()
  })

  it('breaks description ties by weekly time, then login, regardless of record order', () => {
    const now = Date.parse('2026-12-21T07:00:00Z')
    const entries = [...archive, ...([['zeta', 2], ['alpha', 2], ['first', 1]] as const).map(([login, hours]) => ({
      ...study(login, december(17, 11), hours), description: 'five words in this note',
    }))]
    for (const order of [entries, [...entries].reverse()]) {
      expect(winner(recap({ now, week: publishedStudyWeek(now, UTC), entries: order }), 'babbelaar')).toEqual({ login: 'alpha', score: 5 })
    }
  })

  it('counts Unicode words at publication and preserves the earlier archive', () => {
    const now = Date.parse('2026-12-21T06:00:00Z')
    const entries = [...archive,
      { ...study('old-winner', december(10, 11), 1), description: 'één 🌟' },
      { ...study('writer', december(15, 11), 1), description: 'Één\t woord\n مرحبًا  世界\n e\u0301 \u1C89 — 🎉 !!!' },
      { ...study('writer', december(16, 11), 1), description: "l'été," },
      { ...study('writer', december(17, 11), 1), description: '' },
      { ...study('long', december(15, 12), 2), description: 'supercalifragilisticexpialidocious' },
      { ...study('quiet', december(16, 12), 4), description: '🌟 1️⃣ ℹ️ ——\n\t  !?' },
      { ...study('not-yet', december(20, 22), 1), description: 'completed at the next local midnight so do not score' }]
    const at = (instant: number, input = entries) =>
      recap({ now: instant, zone: BRUSSELS, week: publishedStudyWeek(instant, BRUSSELS), entries: input })
    expect(winner(at(now - 1), 'babbelaar')).toBeUndefined()
    expect(winner(at(now - 1), 'doorzetter')).toBeUndefined()
    expect(winner(at(now), 'babbelaar')).toEqual({ login: 'writer', score: 8 })
    expect(winner(at(now, entries.filter(({ login }) => !['writer', 'long'].includes(login))), 'babbelaar')).toBeUndefined()
  })

  it('awards positive Doorzetter points with exact ties broken by weekly time and then login', () => {
    const now = Date.parse('2026-12-21T09:00:00Z')
    const entries = [...archive, study('zeta', december(15, 11), 1),
      study('alpha', december(16, 11), 1), study('early', december(17, 11), 1),
      ...['zeta', 'alpha', 'early'].map((login) => study(login, december(18, 11), 2))]
    const run = (log: TimeEntry[], eligibleMembers?: Set<string>) =>
      recap({ entries: log, eligibleMembers, now, week: publishedStudyWeek(now, UTC) })
    expect(winner(run(entries), 'doorzetter')).toEqual({ login: 'alpha', score: 60 })
    expect(winner(run([...entries].reverse()), 'doorzetter')).toEqual({ login: 'alpha', score: 60 })
    expect(winner(run(entries, new Set(['zeta', 'early'])), 'doorzetter')).toEqual({ login: 'early', score: 60 })
    expect(winner(run([...entries, study('zeta', december(18, 11), 1, null, 'overlap')]), 'doorzetter'))
      .toEqual({ login: 'alpha', score: 60 })
    const durationTie = [...archive, study('zeta', december(15, 11), 1),
      study('alpha', december(16, 11), 4), study('beta', december(16, 11), 4)]
    expect(winner(run(durationTie), 'doorzetter')).toEqual({ login: 'alpha', score: 60 })
    expect(winner(run(entries, new Set(['zeta'])), 'doorzetter')).toBeUndefined()
    expect(winner(run(entries.filter((row) => row.start >= december(18, 11) || row.start < december(14, 0))), 'doorzetter')).toBeUndefined()
    const timers = [{ ...study('alpha', december(20, 11), 1) }]
    expect(winner(recap({ entries, now, week: publishedStudyWeek(now, UTC), timers }), 'doorzetter')).toBeUndefined()
  })

  it('awards the highest recorded time on one local day, breaking ties by weekly time across a clock change', () => {
    const now = Date.parse('2026-10-26T12:00:00Z')
    const entries = [study('earlier', '2026-09-28T07:00:00Z', 1),
      study('overnight', '2026-10-24T21:00:00Z', 5), study('same-day', '2026-10-25T09:00:00Z', 4),
      study('steady', '2026-10-22T09:00:00Z', 3), study('steady', '2026-10-23T09:00:00Z', 3),
      study('not-yet', '2026-10-26T07:00:00Z', 9)]
    const input = { entries, now, zone: BRUSSELS, week: publishedStudyWeek(now, BRUSSELS) }
    expect(winner(recap(input), 'grinder')?.login).toBe('steady')
    expect(winner(recap(input), 'peakDay')).toEqual(
      { login: 'overnight', score: 4 * HOUR_MS, dayStart: Date.parse('2026-10-24T22:00:00Z') })
    expect(winner(recap(input), 'weekendWarrior')?.score).toBe(5 * HOUR_MS)
    expect(winner(recap({ ...input, verified: false }), 'peakDay')).toBeUndefined()
  })

  it('does not award specialization below the minimum or a first full-week personal record', () => {
    const entries = [study('earlier', ANCHOR, .5), study('tiny', december(7, 11), 2.75)]
    const result = recap({ entries })
    expect(winner(result, 'specialist')).toBeUndefined()
    expect(winner(result, 'recordBreaker')).toBeUndefined()
    expect(winner(result, 'nightOwl')).toBeUndefined()
    expect(winner(result, 'earlyBird')).toBeUndefined()
  })
  it('uses completed sessions once and requires both Focusser thresholds', () => {
    const sessions = (login: string, count: number, hours: number) => Array.from({ length: count }, (_unused, index) =>
      study(login, december(index + 7, 11), hours))
    const entries = [study('earlier', ANCHOR, .5), ...sessions('qualified', 5, 2), ...sessions('four', 4, 3),
      ...sessions('under-ten', 5, 1.99), study('crossed-in', december(6, 20), 8), study('crossed-out', december(13, 17), 9)]
    const result = recap({ entries })
    expect(winner(result, 'focusser')).toMatchObject({ login: 'qualified', count: 5, score: 2 * HOUR_MS })
    expect(winner(result, 'marathon')).toMatchObject({ login: 'crossed-in', score: 8 * HOUR_MS })
    const next = NOW + 7 * 24 * HOUR_MS
    expect(winner(recap({ entries, now: next, week: completedStudyWeek(next, UTC) }), 'marathon'))
      .toMatchObject({ login: 'crossed-out', score: 9 * HOUR_MS })
  })
  it('counts a session completed at Brussels Monday midnight in the new half-open week', () => {
    const entries = [study('earlier', ANCHOR, .5), study('midnight', '2026-12-13T18:00:00Z', 5),
      study('old-week', '2026-12-10T08:00:00Z', 2), study('new-week', '2026-12-14T08:00:00Z', 3)]
    const previous = recap({ entries, zone: BRUSSELS, week: publishedStudyWeek(NOW, BRUSSELS) })
    const next = NOW + 7 * 24 * HOUR_MS
    const current = recap({ entries, now: next, zone: BRUSSELS, week: publishedStudyWeek(next, BRUSSELS) })
    expect(winner(previous, 'marathon')?.login).toBe('old-week')
    expect(winner(current, 'marathon')).toMatchObject({ login: 'midnight', score: 5 * HOUR_MS })
    const completionOnly = recap({ entries: entries.filter(({ login }) => login !== 'new-week'), now: next,
      zone: BRUSSELS, week: publishedStudyWeek(next, BRUSSELS) })
    expect(completionOnly.team.ms).toBe(0)
    expect(completionOnly.awards).toMatchObject([{ id: 'marathon', winner: { login: 'midnight', score: 5 * HOUR_MS } }])
  })
  it('resolves exact ties deterministically without changing shared standings or inventing second place', () => {
    const entries = [study('earlier', ANCHOR, .5), study('zeta', december(7, 6), 4), study('alpha', december(7, 6), 4),
      study('third', december(8, 6), 3)]
    const result = recap({ entries })
    expect(result.team.ranking.map(({ rank }) => rank)).toEqual([1, 1, 3])
    expect(winner(result, 'runnerUp')).toBeUndefined()
    expect(winner(result, 'grinder')?.login).toBe('alpha')
    expect(winner(result, 'podiumKing')).toMatchObject({ login: 'alpha', score: 1 })
    expect(recap({ entries: [...entries].reverse() }).awards).toEqual(result.awards)
  })
})
