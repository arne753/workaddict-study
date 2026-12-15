import { useQuery } from '@tanstack/react-query'
import { enGB } from 'date-fns/locale'
import { useEffect, useState } from 'react'
import { Avatar } from '../../components/bits'
import { publishedStudyWeek, wrappedWeekFromId, wrappedWeekId } from '../../domain/wrappedWeek'
import { addDays, format } from '../../domain/zoned'
import { useSessionData } from '../auth/AuthContext'
import { useWrappedReleaseClock } from '../wrapped/useWrappedReleaseClock'
import { diagnosticStorageKey, queryFailure } from './diagnosticData'
import { trackedWrappedWeeks, wrappedViewReport, type WrappedViewFilter } from './wrappedAnalyticsReport'

const number = new Intl.NumberFormat('en-GB')
const percent = new Intl.NumberFormat('en-GB', { style: 'percent', maximumFractionDigits: 1 })
const weekLabel = (id: string) => `Week ${Number(id.slice(6))}, ${id.slice(0, 4)}`

export function WrappedAnalytics({ onAccessLost }: { onAccessLost: () => void }) {
  const { adapter, session, user } = useSessionData()
  const [selected, setSelected] = useState('')
  const [filter, setFilter] = useState<WrappedViewFilter>('all')
  const query = useQuery({
    queryKey: ['wrapped-analytics', diagnosticStorageKey(session, user.login)],
    queryFn: () => adapter.getWrappedAnalytics(),
    gcTime: 0,
    networkMode: 'always',
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  useEffect(() => {
    if (query.error && queryFailure(query.error) === 'access') onAccessLost()
  }, [onAccessLost, query.error])
  const zone = query.data?.zone ?? 'UTC'
  const now = useWrappedReleaseClock(zone)
  const latest = publishedStudyWeek(now, zone)
  const latestId = wrappedWeekId(latest)
  const allMembers = query.data?.members ?? []
  const weeks = trackedWrappedWeeks(allMembers, latestId)
  const id = selected && weeks.includes(selected) ? selected : latestId
  const week = id === latestId ? latest : wrappedWeekFromId(id, zone) ?? latest
  const report = wrappedViewReport(allMembers, id, filter)
  const date = (timestamp: number | Date) => format(timestamp, 'PP', { locale: enGB }, zone)
  const times = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone })

  return <div className="wrapped-analytics-body" aria-busy={query.isFetching}>
    <div className="row wrap technical-heading">
      <button type="button" className="btn btn-sm" disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh</button>
    </div>
    {query.isFetching ? <p role="status" className="small muted">Loading Weekly Wrapped analytics…</p> : query.isError ?
      <p role="status" className="small">Weekly Wrapped analytics could not be loaded. Try refreshing.</p> : query.data && <>
        <div className="row wrap wrapped-analytics-filters">
          <label>Recap week <select value={id} onChange={(event) => setSelected(event.target.value === latestId ? '' : event.target.value)}>
            {weeks.map((option) => <option key={option} value={option}>{weekLabel(option)}{option === latestId ? ' (latest)' : ''}</option>)}
          </select></label>
          <label>Show <select value={filter} onChange={(event) => setFilter(event.target.value as WrappedViewFilter)}>
            <option value="all">Everyone</option>
            <option value="viewed">Viewed</option>
            <option value="notRecorded">Not recorded</option>
          </select></label>
        </div>
        <p className="small muted">Reporting dates: {date(week.start)} – {date(addDays(week.start, 6, zone))} ({zone})</p>
        <dl className="technical-grid">
          <div><dt>Total members</dt><dd>{number.format(report.total)}</dd></div>
          <div><dt>Viewed</dt><dd>{number.format(report.viewed)}</dd></div>
          <div><dt>Not recorded</dt><dd>{number.format(report.notRecorded)}</dd></div>
          <div><dt>View rate</dt><dd>{report.total ? percent.format(report.rate) : '—'}</dd></div>
        </dl>
        <progress aria-label="View rate" max={Math.max(1, report.total)} value={report.viewed} />
        <p className="small muted">Counts use current members with write access, as required to sign in. “Not recorded” does not mean the recap was not opened.</p>
        {report.legacy > 0 && <p className="small muted">Legacy markers included in the view rate: {number.format(report.legacy)}. Older versions only recorded that the dialog opened; recap loading was not verified.</p>}
        {report.unavailable > 0 && <p className="small muted">Unavailable records: {number.format(report.unavailable)}. The view rate uses recorded openings only.</p>}
        <div className="wrapped-analytics-table">
          <table aria-label="Weekly Wrapped member views">
            <thead><tr><th scope="col">Member</th><th scope="col">Status</th><th scope="col">First opened</th></tr></thead>
            <tbody>{report.rows.length ? report.rows.map(({ member, status, openedAt }) =>
              <tr key={member.login}>
                <th scope="row"><span className="row" title={`@${member.login}`}><Avatar member={member} />{member.displayName || member.name || member.login}</span></th>
                <td>{status === 'viewed' ? openedAt ? 'Viewed' : 'Viewed (legacy marker)' : status === 'notRecorded' ? 'Not recorded' : 'Unavailable'}</td>
                <td>{openedAt ? <time dateTime={openedAt}>{times.format(new Date(openedAt))}</time> : status === 'viewed' ? 'Original time unknown' : '—'}</td>
              </tr>) : <tr><td colSpan={3}>No members match this filter.</td></tr>}</tbody>
          </table>
        </div>
      </>}
  </div>
}
