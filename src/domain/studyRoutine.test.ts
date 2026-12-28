import { expect, it } from 'vitest'
import { HOUR_MS, studyDays, type StudySession } from './studyAnalytics'
import { routineScores } from './studyRoutine'
import { poolAward } from './wrappedAwardIds'
import { weeklyWrapped } from './weeklyWrapped'
import { wrappedWeekFromId } from './wrappedWeek'
import { formattedAward } from '../features/wrapped/wrappedFormatting'

const zone = 'Europe/Brussels'
const week = wrappedWeekFromId('2026-W53', zone)!
const days = studyDays(week, zone)
const now = Date.parse('2027-01-04T06:00:00Z')
const session = (start: number, hours: number, login = 'alice'): StudySession =>
  ({ start, end: start + hours * HOUR_MS, login, projectId: null, running: false })
const schedule = (hours: number[], length = 2, login?: string) =>
  hours.map((hour, i) => session(days[i]!.start + hour * HOUR_MS, length, login))
const score = (sessions: StudySession[]) => routineScores(sessions, days, zone).get('alice')?.score

it('compares daily shapes, including circular schedules, with no advantage for total hours', () => {
  expect(score(schedule([7, 7, 7, 7], 1))).toBe(100)
  expect(score(schedule([19, 19, 19, 19], 4))).toBe(100)
  expect(score(schedule([7, 7.25, 7, 7.25]))).toBe(91.67)
  expect(score(schedule([7, 18, 7, 18], 4))).toBe(33.33)
  expect(score(schedule([1, 7, 13, 19], 4))).toBe(0)
  expect(score(schedule([23, 23, 23, 23, 23, 23], 2))).toBeGreaterThan(70)
  expect(score(days.flatMap(day => [session(day.start, 1), session(day.start + 23 * HOUR_MS, 1)]))).toBe(100)
})

it('unions overlaps before qualification and ignores incomplete and cross-week sessions', () => {
  const short = schedule([8, 8, 8, 8], .75)
  const three = schedule([8, 8, 8])
  expect(score([...short, ...short])).toBeUndefined()
  expect(score([...three, session(week.end - HOUR_MS, 2), session(week.start - 1, 2),
    { ...session(days[5]!.start, 3), running: true }])).toBeUndefined()
  const combined = [...short, ...schedule([8.25, 8.25, 8.25, 8.25], .75)]
  expect(score(combined.reverse())).toBe(100)
})

it('measures elapsed time through skipped and repeated local hours', () => {
  for (const [id, elapsed] of [['2027-W12', 23], ['2027-W43', 25]] as const) {
    const calendar = studyDays(wrappedWeekFromId(id, zone)!, zone)
    const sunday = calendar[6]!
    expect(sunday.end - sunday.start).toBe(elapsed * HOUR_MS)
    const sessions = calendar.slice(-4).map(day => session(day.start + 1.5 * HOUR_MS, 1))
    expect(routineScores(sessions, calendar, zone).get('alice')?.count).toBe(4)
    expect(routineScores([...sessions.slice(0, 3), session(sessions[3]!.start, 59 / 60)], calendar, zone).size).toBe(0)
  }
})

it('pins the draw across publication, cache reuse, archive, viewers, and empty categories', () => {
  const entries = [...schedule([7, 7, 7, 7], 1), ...schedule([7, 18, 7, 18], 4, 'bob')].map((s, i) => {
    const start = new Date(s.start).toISOString()
    const end = new Date(s.end).toISOString()
    return { login: s.login, start, end, createdAt: start, updatedAt: end, id: String(i), projectId: null, tagIds: [],
      description: s.login === 'bob' ? 'many words here' : '' }
  })
  const input = { entries, timers: [], login: 'bob', workspaceId: 'c', zone, week, verified: true, now }
  const pool = (overrides = {}) => weeklyWrapped({ ...input, ...overrides }).awards.filter(a => a.id === 'babbelaar' || a.id === 'nineToFive')
  expect(pool({ now: now - 1 })).toEqual([])
  const selected = pool()
  expect(selected).toEqual([{ id: 'nineToFive', winner: { login: 'alice', score: 100, count: 4 } }])
  expect(formattedAward(selected[0]!, zone, () => '')).toEqual({ score: '100 / 100' })
  for (const workspaceId of ['a', 'c', 'demo', '[1,"main"]', '[2,"main"]']) expect(pool({ workspaceId })).toEqual(selected)
  expect(pool({ login: 'alice', now: now + 14 * 24 * HOUR_MS, entries: [...entries].reverse() })).toEqual(selected)
  expect(pool({ entries: entries.slice(-3) })).toEqual([])
  const next = {
    week: wrappedWeekFromId('2027-W01', zone)!, now: now + 7 * 24 * HOUR_MS,
    entries: entries.map(e => {
      const shift = (time: string) => new Date(Date.parse(time) + 7 * 24 * HOUR_MS).toISOString()
      return { ...e, start: shift(e.start), end: shift(e.end) }
    }),
  }
  expect(pool({ ...next, workspaceId: 'demo' })[0]?.id).toBe('babbelaar')
  expect(pool({ ...next, workspaceId: 'a' })).toEqual(selected)
  expect(pool({ ...next, entries: next.entries.map(e => ({ ...e, description: '' })), workspaceId: 'demo' })).toEqual([])
  expect(pool({ ...next, entries: next.entries.slice(-3), workspaceId: 'a' })).toEqual([])
  expect(pool({ verified: false })).toEqual([])
  const tied = entries.map((e, i) => i < 4 ? e : { ...e, start: entries[i - 4]!.start,
    end: new Date(Date.parse(entries[i - 4]!.start) + 4 * HOUR_MS).toISOString() })
  expect(pool({ entries: tied.reverse() })).toEqual(selected)
  const fifth = { ...tied[0]!, id: 'five', start: '2027-01-01T06:00:00Z', end: '2027-01-01T10:00:00Z' }
  expect(pool({ entries: [...tied, fifth] })[0]?.winner).toEqual({ login: 'bob', score: 100, count: 5 })
})

it('keeps W52 and prior draws intact and allows consecutive repeats with balanced long-run frequencies', () => {
  expect(poolAward('2026-W52', 'c')).toBe('babbelaar')
  const draws = Array.from({ length: 1040 }, (_, i) =>
    poolAward(String(2027 + Math.floor(i / 52)) + '-W' + String(1 + i % 52).padStart(2, '0'), 'a'))
  expect(draws.some((value, i) => i > 0 && value === draws[i - 1])).toBe(true)
  expect(draws.filter(d => d === 'nineToFive').length / draws.length).toBeCloseTo(.5, 1)
})
