import { describe, expect, it } from 'vitest'
import { buildTeamRows, isRunningTooLong, suggestedStopEnd, teamHistory } from './teamNow'
import { clipEntries, withActiveEntries } from './intervals'
import { presetRange } from './studyRange'
import { durationMs } from './time'
import type { RunningTimer, TimeEntry } from './types'

const H = 3_600_000
const M = 60_000

/** Local time on 2026-09-21. */
const at = (h: number, m = 0, day = 21) => new Date(2026, 8, day, h, m)

function timer(login: string, start: Date): RunningTimer {
  return {
    id: `t-${login}`,
    login,
    start: start.toISOString(),
    description: 'Work',
    projectId: null,
    tagIds: [],
  }
}

function entry(login: string, start: Date, end: Date): TimeEntry {
  const iso = start.toISOString()
  return {
    id: `e-${login}-${iso}`,
    login,
    start: iso,
    end: end.toISOString(),
    description: 'Done',
    projectId: null,
    tagIds: [],
    createdAt: iso,
    updatedAt: iso,
  }
}

const members = ['alice', 'bob', 'carol', 'dave', 'erin', 'frank'].map((login) => ({
  login,
  avatarUrl: null,
}))

describe('isRunningTooLong', () => {
  it('flags timers longer than 10 hours', () => {
    expect(isRunningTooLong(at(1), at(11, 1))).toBe(true)
    expect(isRunningTooLong(at(8), at(12))).toBe(false)
  })

  it('flags timers started before today', () => {
    expect(isRunningTooLong(at(23, 30, 20), at(0, 15))).toBe(true)
  })
})

describe('suggestedStopEnd', () => {
  it('suggests now for a normal timer', () => {
    expect(suggestedStopEnd(at(9), at(10, 30))).toEqual(at(10, 30))
  })

  it('suggests start + 8h for a forgotten timer', () => {
    expect(suggestedStopEnd(at(9, 0, 20), at(7))).toEqual(at(17, 0, 20))
  })

  it('never suggests an end in the future', () => {
    expect(suggestedStopEnd(at(23, 30, 20), at(0, 15))).toEqual(at(0, 15))
  })
})

describe('buildTeamRows', () => {
  const now = at(12)

  it('ignores a malformed historical record without suppressing a matching active timer', () => {
    const active = timer('alice', at(11, 30))
    const valid = entry('alice', at(8), at(9))
    const invalid = { ...valid, id: active.id, end: 'invalid' }
    const rows = buildTeamRows({ members, timers: [active], entries: [invalid, valid], now })
    expect(rows[0]).toMatchObject({ member: { login: 'alice' }, periodMs: H + 30 * M, timer: active, latest: valid })
  })

  it('ranks the whole roster by duration with username ties and zero-time members', () => {
    const rows = buildTeamRows({
      members,
      timers: [timer('bob', at(11, 18)), timer('carol', at(8, 45)), timer('alice', at(9))],
      entries: [entry('erin', at(8), at(11)), entry('dave', at(6), at(9))],
      now,
    })
    expect(rows.map((r) => r.member.login)).toEqual(['carol', 'alice', 'dave', 'erin', 'bob', 'frank'])
  })

  it('sums entries starting today plus the running timer', () => {
    const rows = buildTeamRows({
      members,
      timers: [timer('bob', at(11, 18))],
      entries: [
        entry('bob', at(6), at(10, 28)),
        entry('bob', at(9, 0, 20), at(17, 0, 20)), // yesterday, ignored
      ],
      now,
    })
    const bob = rows.find((r) => r.member.login === 'bob')!
    expect(bob.elapsedMs).toBe(42 * M)
    expect(bob.periodMs).toBe(4 * H + 28 * M + 42 * M)
  })

  it('reports the latest end today for idle members', () => {
    const rows = buildTeamRows({
      members,
      timers: [],
      entries: [entry('erin', at(8), at(11)), entry('erin', at(12, 30), at(14))],
      now: at(15),
    })
    const erin = rows.find((r) => r.member.login === 'erin')!
    expect(erin.periodMs).toBe(4 * H + 30 * M)
    expect(erin.lastEnd).toBe(at(14).toISOString())
    const frank = rows.find((r) => r.member.login === 'frank')!
    expect(frank.periodMs).toBe(0)
    expect(frank.lastEnd).toBeNull()
  })

  it('flags forgotten timers', () => {
    const rows = buildTeamRows({
      members,
      timers: [timer('dave', at(9, 0, 20))],
      entries: [],
      now,
    })
    // Only the part since midnight counts toward today.
    expect(rows[0]).toMatchObject({ tooLong: true, periodMs: 12 * H })
  })

  it('lists members with a timer who are missing from the member list', () => {
    const rows = buildTeamRows({
      members: [],
      timers: [timer('zoe', at(11))],
      entries: [],
      now,
    })
    expect(rows.map((r) => r.member.login)).toEqual(['zoe'])
  })

  it('re-ranks as the clock advances without changing the historical range or hiding live work', () => {
    const ongoing = timer('bob', at(11, 0, 20))
    const input = { members, timers: [ongoing], entries: [entry('alice', at(1, 0, 20), at(8, 0, 20))] }
    const yesterday = presetRange('yesterday', now)
    const historical = buildTeamRows({ ...input, range: yesterday, now })
    expect(historical[0]).toMatchObject({ member: { login: 'bob' }, timer: ongoing, periodMs: 13 * H })
    const active = { ...input, timers: [timer('bob', at(11))], entries: [entry('alice', at(9), at(10, 30))] }
    expect(buildTeamRows({ ...active, now })[0]?.member.login).toBe('alice')
    expect(buildTeamRows({ ...active, now: at(13) })[0]?.member.login).toBe('bob')
  })

  it('matches Statistics clipping across DST and never counts a stale timer twice', () => {
    const stamp = new Date('2026-10-25T13:00:00Z')
    const range = presetRange('today', stamp, 'Europe/Brussels')
    const finished = { ...entry('alice', new Date('2026-10-24T21:00:00Z'), new Date('2026-10-25T03:00:00Z')), projectId: 'old' }
    const active = { ...timer('bob', new Date('2026-10-24T23:00:00Z')), projectId: 'current' }
    const manualFuture = entry('bob', new Date('2026-10-25T19:00:00Z'), new Date('2026-10-25T20:00:00Z'))
    const timers = [{ ...finished }, active, { ...active }, { ...active, id: 'pending', login: 'carol' }]
    const entries = [finished, manualFuture]
    const rows = buildTeamRows({ members, timers, entries, range, now: stamp })
    const stats = clipEntries(withActiveEntries(entries, timers, stamp.getTime()), range)
    for (const row of rows) {
      expect(row.periodMs).toBe(stats.filter((record) => record.login === row.member.login)
        .reduce((sum, record) => sum + durationMs(record.start, record.end), 0))
    }
    expect(rows.find(({ member }) => member.login === 'alice')).toMatchObject({ periodMs: 5 * H, timer: null })
    expect(rows.find(({ member }) => member.login === 'alice')?.projectMs).toEqual(new Map([['old', 5 * H]]))
    expect(rows[0]).toMatchObject({ member: { login: 'bob' }, periodMs: 15 * H, lastEnd: null })
    expect(rows[0]?.projectMs).toEqual(new Map([[null, H], ['current', 14 * H]]))
  })
  it('updates only the running project without mutating the cached durations', () => {
    const range = presetRange('today', now)
    const finished = { ...entry('alice', at(8), at(9)), projectId: 'current' }
    const active = { ...timer('alice', at(11)), projectId: 'current' }
    const history = teamHistory([finished], range, range.from)
    const first = buildTeamRows({ members, timers: [active], now, history })[0]!
    const next = buildTeamRows({ members, timers: [active], now: at(12, 1), history })[0]!
    expect(first.projectMs).toEqual(new Map([['current', 2 * H]]))
    expect(next.projectMs).toEqual(new Map([['current', 2 * H + M]]))
    expect(history.members.get('alice')?.projectMs).toEqual(new Map([['current', H]]))
  })
})
