import type { WrappedAnalyticsSnapshot } from '../../storage/types'

export type WrappedViewFilter = 'all' | 'viewed' | 'notRecorded'

export function trackedWrappedWeeks(members: WrappedAnalyticsSnapshot['members'], latest: string): string[] {
  const weeks = new Set([latest])
  for (const { views } of members) {
    for (const id of Object.keys(views ?? {})) if (id <= latest) weeks.add(id)
  }
  return [...weeks].sort().reverse()
}

export function wrappedViewReport(members: WrappedAnalyticsSnapshot['members'], week: string, filter: WrappedViewFilter) {
  let viewed = 0
  let legacy = 0
  let notRecorded = 0
  let unavailable = 0
  const rows = members.flatMap(({ member, views }) => {
    const status = views === null ? 'unavailable' : Object.hasOwn(views, week) ? 'viewed' : 'notRecorded'
    const openedAt = views?.[week] ?? null
    if (status === 'viewed') {
      viewed += 1
      if (openedAt === null) legacy += 1
    }
    else if (status === 'notRecorded') notRecorded += 1
    else unavailable += 1
    return filter === 'all' || filter === status ? [{ member, status, openedAt }] : []
  })
  return { rows, total: members.length, viewed, legacy, notRecorded, unavailable, rate: members.length ? viewed / members.length : 0 }
}
