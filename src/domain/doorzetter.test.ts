import { scoreDoorzetter } from './doorzetter'
import type { StudySession } from './studyAnalytics'
import { wrappedWeekFromId } from './wrappedWeek'

const minute = 60_000
const window = { start: 0, end: 240 * minute }
const session = (login: string, start: number, end: number): StudySession =>
  ({ login, start: start * minute, end: end * minute, projectId: null, running: false })

it.each([
  [10, [81n, 64n, 49n, 36n, 25n, 16n, 9n, 4n, 1n, 0n]],
  [15, [196n, 169n, 144n, 121n, 100n, 81n, 64n, 49n, 36n, 25n, 16n, 9n, 4n, 1n, 0n]],
] as const)('uses the exact quadratic weights with %i weekly members', (count, weights) => {
  for (const [index, weight] of weights.entries()) {
    const sessions = Array.from({ length: count }, (_, login) => login <= index
      ? session(String(login), 0, 60) : session(String(login), 60, 120))
    const result = scoreDoorzetter(sessions, window)
    expect(result.denominator).toBe(minute * Number(weights[0]))
    expect(result.scores.get('0')?.numerator).toBe(60n * BigInt(minute) * weight)
  }
})

it('splits a long session at starts and ends, merging overlapping sessions per login', () => {
  const sessions = [session('writer', 0, 240), session('Writer', 12, 72), session('second', 60, 120),
    session('third', 120, 240), session('fourth', 120, 240), ...Array.from({ length: 6 }, (_, index) =>
      session(`member-${index}`, 180, 240)), session('second', 180, 240)]
  const { scores, denominator } = scoreDoorzetter(sessions, window)
  expect(scores.get('writer')).toEqual({ numerator: 60n * 60_000n * (81n + 64n + 49n), studyMs: 240 * minute })
  expect(Number(scores.get('writer')?.numerator) / denominator).toBeCloseTo(143.7037037)
  expect(scores.get('second')?.numerator).toBe(60n * 60_000n * 64n)
  expect(scoreDoorzetter([...sessions].reverse(), window).scores).toEqual(scores)
})

it.each([
  ['2027-W12', '2027-03-28T00:30:00Z', '2027-03-28T01:30:00Z', 167],
  ['2027-W43', '2027-10-31T00:30:00Z', '2027-10-31T01:30:00Z', 169],
])('clips the half-open Brussels week %s and uses elapsed time across the clock change', (id, from, until, hours) => {
  const week = wrappedWeekFromId(id, 'Europe/Brussels')!
  expect(week.end - week.start).toBe(hours * 60 * minute)
  const list = [session('before', week.start / minute - 45, week.start / minute + 10),
    session('after', week.end / minute - 20, week.end / minute + 60),
    session('shift', Date.parse(from) / minute, Date.parse(until) / minute),
    session('overlap', Date.parse(until) / minute - 30, Date.parse(until) / minute),
    session('outside', week.end / minute, week.end / minute + 5)]
  const result = scoreDoorzetter(list, week)
  expect(result.denominator).toBe(9 * minute)
  expect(result.scores.get('before')?.numerator).toBe(10n * 60_000n * 9n)
  expect(result.scores.get('after')?.numerator).toBe(20n * 60_000n * 9n)
  expect(result.scores.get('shift')?.numerator).toBe(30n * 60_000n * (9n + 4n))
  expect(result.scores.has('outside')).toBe(false)
})

it('omits empty and single-member weeks and excludes non-eligible or running records', () => {
  const sessions = [session('alone', 0, 10), session('departed', 0, 10),
    { ...session('live', 0, 10), running: true }, session('zero', 10, 10)]
  expect(scoreDoorzetter([], window).scores.size).toBe(0)
  expect(scoreDoorzetter(sessions, window, new Set(['alone', 'live', 'zero'])).scores.size).toBe(0)
  expect([...scoreDoorzetter(sessions, window).scores.values()].map(({ numerator }) => numerator)).toEqual([0n, 0n])
})
