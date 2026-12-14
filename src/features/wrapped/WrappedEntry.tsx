import { memo, useCallback, useId, useMemo, useRef, useState } from 'react'
import { Spinner } from '../../components/bits'
import type { RunningTimer, TimeEntry, Workspace } from '../../domain/types'
import { publishedStudyWeek } from '../../domain/wrappedWeek'
import { useSessionData } from '../auth/AuthContext'
import { useWrappedReleaseClock } from './useWrappedReleaseClock'
import { useWrappedViewed } from './useWrappedViewed'
import { wrappedCopy as copy } from './wrappedCopy'
import './wrappedEntry.css'

type LoadedStory = (typeof import('./WrappedStory'))['default']

export default memo(function WrappedEntry({ zone, workspace, entries, timers, verified, waiting }: {
  zone: string; workspace: Workspace; entries: readonly TimeEntry[] | undefined
  timers: readonly RunningTimer[] | undefined; verified: boolean; waiting: boolean
}) {
  const { user } = useSessionData()
  const now = useWrappedReleaseClock(zone)
  const week = useMemo(() => publishedStudyWeek(now, zone), [now, zone])
  const { seenKey, unread, sync, syncFailed, noteOpened, retry } = useWrappedViewed(week)
  const privacy = useId()
  const [dialog, setDialog] = useState<{ preference: string; at: number; Story: LoadedStory }>()
  const pending = useRef(false)
  const [opening, setOpening] = useState(false)
  const [failed, setFailed] = useState(false)
  const close = useCallback(() => setDialog(undefined), [setDialog])
  const open = () => {
    if (pending.current) return
    pending.current = true
    setOpening(true)
    setFailed(false)
    const at = Date.now()
    void import('./WrappedStory').then((module) => setDialog({ preference: seenKey, at, Story: module.default }))
      .catch(() => setFailed(true)).finally(() => { pending.current = false; setOpening(false) })
  }
  return <div className="wrapped-launcher" lang="nl">
    <button className={`wrapped-entry${unread ? ' wrapped-entry-new' : ' wrapped-entry-replay'}`} type="button"
      lang="nl" aria-describedby={sync ? privacy : undefined} aria-haspopup="dialog" aria-busy={opening}
      onClick={(event) => { event.currentTarget.focus(); open() }}>
      <span className="wrapped-entry-spark" aria-hidden="true">✷</span>
      <span className="wrapped-entry-copy">
        <strong>{unread ? copy.available : copy.revisit}</strong>
        {unread && <span>{copy.availableHint}</span>}
      </span>
      {unread && <span className="wrapped-entry-tag">{copy.new}</span>}
    </button>
    {sync && <p id={privacy} className="small muted wrapped-privacy">{copy.viewPrivacy}</p>}
    {syncFailed && <p className="small muted wrapped-privacy" role="status">{copy.viewSyncFailed}{' '}
      <button type="button" className="btn btn-sm" onClick={retry}>{copy.retry}</button>
    </p>}
    {opening && <Spinner label={copy.opening} />}
    {failed && <p className="small muted" role="status">{copy.openingFailed}</p>}
    {dialog?.preference === seenKey && <dialog.Story login={user.login} workspace={workspace} entries={entries} timers={timers}
      now={dialog.at} zone={zone} verified={verified} waiting={waiting} onClose={close} onOpen={noteOpened} />}
  </div>
})
