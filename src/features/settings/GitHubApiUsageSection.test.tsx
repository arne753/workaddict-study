import { act, render, screen } from '@testing-library/react'
import { afterEach } from 'vitest'
import '../../i18n'
import { GitHubApiUsageTracker } from '../../storage/github/apiUsage'
import { GitHubApiUsageSection } from './GitHubApiUsageSection'

afterEach(() => vi.useRealTimers())

it('shows missing, low and stale readings, and distinguishes secondary throttling', () => {
  vi.useFakeTimers()
  const usage = new GitHubApiUsageTracker()
  render(<GitHubApiUsageSection usage={usage} />)
  expect(screen.getByText(/No quota information/)).toBeVisible()
  const now = Date.now()
  act(() => usage.observe(new Headers({
    'x-ratelimit-limit': '6000', 'x-ratelimit-remaining': '350', 'x-ratelimit-used': '5650',
    'x-ratelimit-reset': String(Math.floor(now / 1000) + 3600),
  })))
  expect(screen.getByText('5,650 / 6,000 requests used')).toBeVisible()
  expect(screen.getByText('350 remaining')).toBeVisible()
  expect(screen.getByText(/quota is low/)).toBeVisible()
  act(() => usage.limit({ kind: 'secondary', until: now + 30_000 }))
  expect(screen.getByText(/secondary rate limit/)).toBeVisible()
  expect(screen.queryByText(/quota is exhausted/)).toBeNull()
  act(() => vi.advanceTimersByTime(301_000))
  expect(screen.getByText(/reading is out of date/)).toBeVisible()
  expect(screen.queryByText(/secondary rate limit/)).toBeNull()
  expect(screen.queryByText(/Resets in/)).toBeNull()
})
