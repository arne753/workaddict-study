import { fireEvent, screen } from '@testing-library/react'
import '../../i18n'
import { createMemoryAdapter } from '../../storage'
import { renderWithSession } from '../../test/renderWithSession'
import type { Session } from '../auth/session'
import { dashboardPeriodKey, useDashboardPeriod } from './useStudyRange'

const alice = { login: 'alice', avatarUrl: null }
const bob = { login: 'bob', avatarUrl: null }
const workspace = { mode: 'github', repo: 'synthetic/history', branch: 'main', token: 'synthetic' } as const

function Period() {
  const [period, setPeriod] = useDashboardPeriod()
  return <button type="button" onClick={() => setPeriod({ preset: 'thisWeek' })}>{period.preset}</button>
}

it('restores a relative preset synchronously and isolates it by login, repository and branch', async () => {
  const adapter = createMemoryAdapter(alice)
  const key = dashboardPeriodKey(workspace, alice.login)
  try {
    const first = await renderWithSession(<Period />, adapter, undefined, workspace)
    fireEvent.click(screen.getByRole('button', { name: 'today' }))
    expect(localStorage.getItem(key)).toBe('{"preset":"thisWeek"}')
    first.unmount()
    const contexts = [
      { session: workspace, user: alice, choice: 'thisWeek' },
      { session: workspace, user: bob, choice: 'today' },
      { session: { ...workspace, branch: 'other' }, user: alice, choice: 'today' },
      { session: { ...workspace, repo: 'synthetic/other' }, user: alice, choice: 'today' },
    ] satisfies { session: Session; user: typeof alice; choice: string }[]
    for (const { session, user, choice } of contexts) {
      const current = await renderWithSession(<Period />, createMemoryAdapter(user), undefined, session)
      expect(screen.getByRole('button', { name: choice })).toBeVisible()
      current.unmount()
    }
  } finally {
    localStorage.removeItem(key)
  }
})
