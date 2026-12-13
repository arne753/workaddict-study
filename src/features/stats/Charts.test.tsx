import { render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import { EMPTY_WORKSPACE } from '../../domain/types'
import { getZone, setDeviceZone } from '../../timeZone'
import '../../i18n'
import { HoursBarChart } from './Charts'
import { presetRange, timeBuckets, type Bucket } from './stats'

/** Reports a fixed container size, like the chart card on a phone. */
function stubResizeObserver(width: number, height = 260) {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe() {
        this.cb([{ contentRect: { width, height } } as ResizeObserverEntry], this as never)
      }
      unobserve() {}
      disconnect() {}
    },
  )
}

const tickTexts = (container: HTMLElement) =>
  [...container.querySelectorAll('.recharts-xAxis-tick-labels text')]
    .map((t) => t.textContent ?? '')
    .filter(Boolean)

describe('HoursBarChart axis', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-12T10:00:00Z') }))
  afterEach(() => {
    setDeviceZone(null)
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('labels every day of "Past two weeks" on a 320 px phone', async () => {
    stubResizeObserver(258) // 320 px screen minus page and card padding
    const range = presetRange('lastTwoWeeks')
    const buckets = timeBuckets([], range, EMPTY_WORKSPACE)
    const { container } = render(<HoursBarChart buckets={buckets} projects={[]} granularity="day" zone={getZone()} />)

    await waitFor(() => expect(tickTexts(container)).toHaveLength(14))
    const texts = tickTexts(container)
    expect(texts[0]).toBe('29T')
    expect(texts).toContain('5M')
    expect(texts[13]).toBe('12M')
  })

  it('keeps long labels on desktop', async () => {
    stubResizeObserver(900)
    const buckets = timeBuckets([], presetRange('lastTwoWeeks'), EMPTY_WORKSPACE)
    const { container } = render(<HoursBarChart buckets={buckets} projects={[]} granularity="day" zone={getZone()} />)

    await waitFor(() => expect(tickTexts(container)).toHaveLength(14))
    expect(tickTexts(container)).toContain('Tue 29')
  })
  it('labels midnight in the reporting zone rather than the device zone', async () => {
    stubResizeObserver(900)
    setDeviceZone('UTC')
    const timeZone = 'Europe/Brussels'
    const range = presetRange('today', new Date('2026-09-20T23:10:00Z'), timeZone)
    const buckets = timeBuckets([], range, { ...EMPTY_WORKSPACE, timeZone })
    const { container } = render(<HoursBarChart buckets={buckets} projects={[]} granularity="day" zone={timeZone} />)
    await waitFor(() => expect(tickTexts(container)).toEqual(['Mon 21']))
  })

  it('updates bar heights independently of the unchanged date axis', async () => {
    stubResizeObserver(900)
    const hour = 3_600_000
    const buckets = (firstHours: number): Bucket[] => [firstHours, 4].map((hours, index) => ({
      start: new Date(Date.UTC(2026, 9, 12 + index)), totalMs: hours * hour, byProject: { subject: hours * hour },
    }))
    const chart = (firstHours: number) => <HoursBarChart buckets={buckets(firstHours)} projects={[
      { key: 'subject', label: 'Synthetic subject', color: '#336699', ms: (4 + firstHours) * hour, share: 1 },
    ]} granularity="day" zone="UTC" />
    const { container, rerender } = render(chart(1))
    const firstBar = () => container.querySelector('.recharts-bar-rectangle path')?.getAttribute('d')
    await waitFor(() => expect(firstBar()).toBeTruthy())
    const initial = firstBar()
    expect(tickTexts(container)).toEqual(['Mon 12', 'Tue 13'])
    rerender(chart(2))
    await waitFor(() => {
      expect(firstBar()).toEqual(expect.any(String))
      expect(firstBar()).not.toBe(initial)
    })
    expect(tickTexts(container)).toEqual(['Mon 12', 'Tue 13'])
  })
})
