import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hasSeenWrapped, noteSeenWrapped, wrappedSeenKey } from './seen'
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
})
