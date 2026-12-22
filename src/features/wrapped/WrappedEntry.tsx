import { memo, useCallback, useId, useRef, useState } from 'react'
import { queryOptions, useQueries, useQueryClient } from '@tanstack/react-query'
import { Spinner } from '../../components/bits'
import type { MembershipHistory } from '../../domain/comeback'
import type { RunningTimer, TimeEntry, Workspace } from '../../domain/types'
import { FIRST_OVERNIGHT_NIGHT_OWL_WEEK_ID } from '../../domain/wrappedAwardIds'
import { publishedStudyWeek, wrappedWeekId, type WrappedOpeningProof, type WrappedWeek } from '../../domain/wrappedWeek'
import { useSessionData } from '../auth/AuthContext'
import { keys, useAllEntries } from '../data/hooks'
import type { useWrappedViewed } from './useWrappedViewed'
import { wrappedCopy as copy } from './wrappedCopy'
import { TipButton } from '../../components/InfoTip'
import { Icon } from '../../components/Icon'
import './wrappedEntry.css'

type LoadedStory = (typeof import('./WrappedStory'))['default']

export default memo(function WrappedEntry({ zone, workspace, entries, timers, verifiedFor, waiting, view, eligibleMembers, memberships }: {
  zone: string; workspace: Workspace; entries: readonly TimeEntry[] | undefined
  timers: readonly RunningTimer[] | undefined; verifiedFor: (week: WrappedWeek) => boolean; waiting: boolean
  view: ReturnType<typeof useWrappedViewed>
  eligibleMembers?: ReadonlySet<string>
  memberships?: MembershipHistory
}) {
  const { user, adapter } = useSessionData()
  const cache = useQueryClient()
  const { seenKey, unread, sync, syncFailed, noteOpened, retry } = view
  const { historyRevision, preferenceRevision, wrappedAwardsRevision } = useAllEntries({ enabled: false })
  const privacy = useId()
  const banner = useId()
  const description = [unread && `${banner}-title ${banner}-hint`, sync && privacy].filter(Boolean).join(' ')
  const [dialog, setDialog] = useState<{ preference: string; at: number; Story: LoadedStory }>()
  const pending = useRef(false)
  const [opening, setOpening] = useState(false)
  const [failed, setFailed] = useState(false)
  const [archiveWeeks, setArchiveWeeks] = useState<string[]>([])
  const [selectedArchive, setSelectedArchive] = useState<string>()
  const checkedArchive = useRef(new Set<string>())
  const recoveryAttempts = useRef(new Map<string, symbol>())
  const close = useCallback(() => { setDialog(undefined); setSelectedArchive(undefined) }, [])
  const rosterRevision = adapter.getWrappedTrophyRosterRevision()
  const recoveryWeeks = selectedArchive && !archiveWeeks.includes(selectedArchive) ? [...archiveWeeks, selectedArchive] : archiveWeeks
  useQueries({ queries: recoveryWeeks.map((archivedWeek) => queryOptions({
    queryKey: ['wrapped-archive-recovery', archivedWeek, historyRevision, preferenceRevision, wrappedAwardsRevision, rosterRevision],
    queryFn: async () => {
      const attempt = Symbol()
      recoveryAttempts.current.set(archivedWeek, attempt)
      setArchiveWeeks((weeks) => weeks.includes(archivedWeek) ? weeks : [...weeks, archivedWeek])
      const result = await adapter.getWrappedTrophies(true, undefined, archivedWeek)
      if (result?.confirmedAwards) void cache.invalidateQueries({ queryKey: keys.entriesAll, exact: true })
      if (result && !result.confirmationPending && recoveryAttempts.current.get(archivedWeek) === attempt) {
        recoveryAttempts.current.delete(archivedWeek)
        setArchiveWeeks((weeks) => weeks.filter((id) => id !== archivedWeek))
      }
      return result
    },
    staleTime: Infinity, gcTime: 0, retry: false,
    refetchOnWindowFocus: ({ state }) => !state.data || state.data.confirmationPending ? 'always' : false,
    refetchOnReconnect: ({ state }) => !state.data || state.data.confirmationPending ? 'always' : false,
  })) })
  const onOpen = useCallback((week: WrappedWeek, proof: WrappedOpeningProof) => {
    noteOpened(week, proof)
    const weekId = wrappedWeekId(week)
    const archived = sync && !adapter.readOnly && weekId >= FIRST_OVERNIGHT_NIGHT_OWL_WEEK_ID &&
      week.start < publishedStudyWeek(Date.now(), zone).start
    setSelectedArchive(archived ? weekId : undefined)
    if (!archived || checkedArchive.current.has(weekId)) return
    checkedArchive.current.add(weekId)
    setArchiveWeeks((weeks) => weeks.includes(weekId) ? weeks : [...weeks, weekId])
  }, [noteOpened, sync, adapter, zone])
  const open = () => {
    if (pending.current) return
    pending.current = true
    checkedArchive.current.clear()
    setOpening(true)
    setFailed(false)
    const at = Date.now()
    void import('./WrappedStory').then((module) => setDialog({ preference: seenKey, at, Story: module.default }))
      .catch(() => setFailed(true)).finally(() => { pending.current = false; setOpening(false) })
  }
  return <div className="wrapped-launcher" lang="nl">
    <button className={`wrapped-entry${unread ? ' wrapped-entry-new' : ' wrapped-entry-replay'}`} type="button"
      lang="nl" aria-labelledby={unread ? `${banner}-action` : undefined} aria-describedby={description || undefined}
      aria-haspopup="dialog" aria-busy={opening}
      onClick={(event) => { event.currentTarget.focus(); open() }}>
      {unread ? <>
        <span className="wrapped-entry-spark" aria-hidden="true">✷</span>
        <span className="visually-hidden" id={`${banner}-title`}>{copy.available}</span>
        <span className="visually-hidden" id={`${banner}-hint`}>{copy.availableHint}</span>
        <span id={`${banner}-action`}>{copy.availableAction}</span>
      </> : <>
        <span className="wrapped-entry-spark" aria-hidden="true">✷</span>
        <span className="wrapped-entry-copy"><strong>{copy.revisit}</strong></span>
      </>}
    </button>
    {sync && <>
      <span id={privacy} className="visually-hidden">{copy.viewPrivacy}</span>
      <TipButton className="btn btn-icon wrapped-disclosure" aria-label={copy.privacyLabel} tip={copy.viewPrivacy}
        tipOptions={{ touch: 'tap', interactive: true }}>
        <Icon name="help" size={16} />
      </TipButton>
    </>}
    {syncFailed && <p className="small muted wrapped-privacy" role="status">{copy.viewSyncFailed}{' '}
      <button type="button" className="btn btn-sm" onClick={retry}>{copy.retry}</button>
    </p>}
    {opening && <Spinner label={copy.opening} />}
    {failed && <p className="small muted" role="status">{copy.openingFailed}</p>}
    {dialog?.preference === seenKey && <dialog.Story login={user.login} workspace={workspace} entries={entries} timers={timers}
      now={dialog.at} zone={zone} verifiedFor={verifiedFor} waiting={waiting} eligibleMembers={eligibleMembers} memberships={memberships}
      onClose={close} onOpen={onOpen} />}
  </div>
})
