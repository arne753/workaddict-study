import { beforeEach, describe, expect, it, vi } from 'vitest'
import { legacyWrappedWeekId, wrappedWeekFromId } from '../../domain/wrappedWeek'
import { clearSyncedWrappedViews, hasSeenWrapped, localWrappedViews, noteSeenWrapped, queueWrappedView, wrappedPendingKey, wrappedSeenKey } from './seen'
import type { Session } from '../auth/session'

const session: Session = { mode: 'github', repo: 'Synthetic/Study', branch: 'main', token: 'test-only' }
const current = '2026-12-07'

describe('local recap markers', () => {
  beforeEach(() => localStorage.clear())

  it('scopes a viewed week to the signed-in login, repository and branch', () => {
    const key = wrappedSeenKey(session, 'Student-1')
    noteSeenWrapped(key, current)
    expect(hasSeenWrapped(wrappedSeenKey({ ...session, repo: 'synthetic/study' }, 'student-1'), current)).toBe(true)
    expect(hasSeenWrapped(wrappedSeenKey(session, 'student-2'), current)).toBe(false)
    expect(hasSeenWrapped(wrappedSeenKey({ ...session, branch: 'other' }, 'student-1'), current)).toBe(false)
    expect(hasSeenWrapped(wrappedSeenKey({ ...session, repo: 'synthetic/other' }, 'student-1'), current)).toBe(false)
    expect(hasSeenWrapped(key, '2026-12-14')).toBe(false)
    expect(localStorage.getItem(key)).toBe('["2026-12-07"]')
    expect(key).not.toContain(session.token)
  })

  it('handles corrupted or denied storage and bounds the dates it keeps', () => {
    const key = wrappedSeenKey(session, 'student-1')
    localStorage.setItem(key, 'bad storage')
    expect(hasSeenWrapped(key, current)).toBe(false)
    for (let day = 1; day <= 20; day += 1) noteSeenWrapped(key, `2026-12-${String(day).padStart(2, '0')}`)
    expect(JSON.parse(localStorage.getItem(key)!)).toHaveLength(16)
    const deny = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage disabled') })
    expect(() => noteSeenWrapped(key, current)).not.toThrow()
    deny.mockRestore()
  })

  it('migrates only valid old Monday keys using the ISO week-year without making up an opening time', () => {
    expect(legacyWrappedWeekId('2025-12-29')).toBe('2026-W01')
    expect(legacyWrappedWeekId('2026-02-30')).toBeNull()
    expect(legacyWrappedWeekId('2026-01-01')).toBeNull()
    expect(localWrappedViews('["2025-12-29","2026-01-01","2026-12-07"]', null)).toEqual({ '2026-W01': null, '2026-W50': null })
    expect(wrappedWeekFromId('2026-W53', 'Europe/Brussels')).toMatchObject({ key: '2026-12-28', year: 2026, number: 53 })
    expect(wrappedWeekFromId('2025-W53', 'Europe/Brussels')).toBeNull()
    const dst = wrappedWeekFromId('2026-W13', 'Europe/Brussels')!
    expect(dst.end - dst.start).toBe(167 * 3_600_000)
  })

  it('retains the first local time for retry and clears the pending copy only after remote confirmation', () => {
    const seen = wrappedSeenKey(session, 'student-1')
    const pending = wrappedPendingKey(seen)
    const at = '2026-12-14T06:02:00.000Z'
    noteSeenWrapped(seen, current)
    queueWrappedView(pending, '2026-W50', at)
    queueWrappedView(pending, '2026-W50', '2026-12-14T10:00:00.000Z')
    clearSyncedWrappedViews(pending, { '2026-W49': null })
    expect(localWrappedViews(localStorage.getItem(seen), localStorage.getItem(pending))).toEqual({ '2026-W50': at })
    clearSyncedWrappedViews(pending, { '2026-W50': at })
    expect(localStorage.getItem(pending)).toBeNull()
    expect(hasSeenWrapped(seen, current)).toBe(true)
    expect(localStorage.getItem(wrappedPendingKey(wrappedSeenKey({ ...session, branch: 'another' }, 'student-1')))).toBeNull()
  })

  it('does not evict unsynchronized openings when the older-client list reaches its limit', () => {
    const seen = wrappedSeenKey(session, 'student-1')
    const pending = wrappedPendingKey(seen)
    const at = '2026-12-14T06:02:00.000Z'
    for (let week = 1; week <= 20; week += 1) queueWrappedView(pending, `2026-W${String(week).padStart(2, '0')}`, at)
    expect(Object.keys(localWrappedViews(null, localStorage.getItem(pending)))).toHaveLength(20)
    expect(localWrappedViews(null, localStorage.getItem(pending))['2026-W01']).toBe(at)
  })
})
