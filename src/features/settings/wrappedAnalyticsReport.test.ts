import type { WrappedAnalyticsSnapshot } from '../../storage/types'
import { trackedWrappedWeeks, wrappedViewReport } from './wrappedAnalyticsReport'

it('reports viewed, not recorded and unavailable members distinctly across published weeks', () => {
  const members: WrappedAnalyticsSnapshot['members'] = [
    { member: { login: 'first', avatarUrl: null }, views: { '2026-W50': '2026-12-14T06:03:00.000Z' } },
    { member: { login: 'second', avatarUrl: null }, views: { '2026-W50': null, '2026-W48': null } },
    { member: { login: 'third', avatarUrl: null }, views: {} },
    { member: { login: 'fourth', avatarUrl: null }, views: null },
  ]
  expect(trackedWrappedWeeks(members, '2026-W51')).toEqual(['2026-W51', '2026-W50', '2026-W48'])
  expect(trackedWrappedWeeks(members, '2026-W49')).toEqual(['2026-W49', '2026-W48'])
  expect(wrappedViewReport(members, '2026-W50', 'all')).toMatchObject({
    total: 4, viewed: 2, legacy: 1, notRecorded: 1, unavailable: 1, rate: .5,
    rows: [{ status: 'viewed', openedAt: '2026-12-14T06:03:00.000Z' }, { status: 'viewed', openedAt: null },
      { status: 'notRecorded' }, { status: 'unavailable' }],
  })
  expect(wrappedViewReport(members, '2026-W50', 'viewed').rows.map(({ member }) => member.login)).toEqual(['first', 'second'])
  expect(wrappedViewReport(members, '2026-W50', 'notRecorded').rows.map(({ member }) => member.login)).toEqual(['third'])
  expect(wrappedViewReport([], '2026-W50', 'all')).toMatchObject({ total: 0, rate: 0, rows: [] })
})
