import { memo, useCallback, useId, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Spinner } from '../../components/bits'
import type { MembershipHistory } from '../../domain/comeback'
import type { RunningTimer, TimeEntry, Workspace } from '../../domain/types'
import { FIRST_OVERNIGHT_NIGHT_OWL_WEEK_ID } from '../../domain/wrappedAwardIds'
import { publishedStudyWeek, wrappedWeekId, type WrappedOpeningProof, type WrappedWeek } from '../../domain/wrappedWeek'
import { useSessionData } from '../auth/AuthContext'
import { keys } from '../data/hooks'
import type { useWrappedViewed } from './useWrappedViewed'
import { wrappedCopy as copy } from './wrappedCopy'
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
  const privacy = useId()
  const banner = useId()
  const description = [unread && `${banner}-title ${banner}-hint`, sync && privacy].filter(Boolean).join(' ')
  const [dialog, setDialog] = useState<{ preference: string; at: number; Story: LoadedStory }>()
  const pending = useRef(false)
  const checkedArchive = useRef(new Set<string>())
  const [opening, setOpening] = useState(false)
  const [failed, setFailed] = useState(false)
  const close = useCallback(() => setDialog(undefined), [setDialog])
  const onOpen = useCallback((week: WrappedWeek, proof: WrappedOpeningProof) => {
    noteOpened(week, proof)
    if (!sync || adapter.readOnly || week.start >= publishedStudyWeek(Date.now(), zone).start) return
    const weekId = wrappedWeekId(week)
    if (weekId < FIRST_OVERNIGHT_NIGHT_OWL_WEEK_ID || checkedArchive.current.has(weekId)) return
    checkedArchive.current.add(weekId)
    void adapter.getWrappedTrophies(true, undefined, weekId).then((snapshot) => {
      if (snapshot?.confirmedAwards) void cache.invalidateQueries({ queryKey: keys.entriesAll, exact: true })
    }).catch(() => { /* An archive replay can retry confirmation on the next opening. */ })
  }, [noteOpened, sync, adapter, zone, cache])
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
        <span className="wrapped-entry-intro">
          <span className="wrapped-entry-tag" aria-hidden="true">{copy.new}</span>
          <strong id={`${banner}-title`}>{copy.available}</strong>
          <span id={`${banner}-hint`} className="wrapped-entry-hint">{copy.availableHint}</span>
        </span>
        <span className="wrapped-entry-cta" id={`${banner}-action`}>{copy.availableAction}<span aria-hidden="true">→</span></span>
      </> : <>
        <span className="wrapped-entry-spark" aria-hidden="true">✷</span>
        <span className="wrapped-entry-copy"><strong>{copy.revisit}</strong></span>
      </>}
    </button>
    {sync && <p id={privacy} className="small muted wrapped-privacy">{copy.viewPrivacy}</p>}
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
