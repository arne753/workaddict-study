import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Spinner } from '../../components/bits'
import type { RunningTimer, TimeEntry, Workspace } from '../../domain/types'
import { nextStudyWeekRelease, publishedStudyWeek } from '../../domain/wrappedWeek'
import { useSessionData } from '../auth/AuthContext'
import { hasSeenWrapped, noteSeenWrapped, wrappedSeenKey } from './seen'
import { wrappedCopy as copy } from './wrappedCopy'
import './wrappedEntry.css'

type LoadedStory = (typeof import('./WrappedStory'))['default']

function useReleaseClock(zone: string) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | undefined
    const synchronize = () => {
      clearTimeout(timeout)
      const current = Date.now()
      setNow(current)
      timeout = setTimeout(synchronize, nextStudyWeekRelease(current, zone) - current)
    }
    synchronize()
    document.addEventListener('visibilitychange', synchronize)
    window.addEventListener('pageshow', synchronize)
    window.addEventListener('focus', synchronize)
    return () => {
      clearTimeout(timeout)
      document.removeEventListener('visibilitychange', synchronize)
      window.removeEventListener('pageshow', synchronize)
      window.removeEventListener('focus', synchronize)
    }
  }, [zone])
  return now
}

export default memo(function WrappedEntry({ zone, workspace, entries, timers, verified, waiting }: {
  zone: string; workspace: Workspace; entries: readonly TimeEntry[] | undefined
  timers: readonly RunningTimer[] | undefined; verified: boolean; waiting: boolean
}) {
  const { session, user } = useSessionData()
  const now = useReleaseClock(zone)
  const week = useMemo(() => publishedStudyWeek(now, zone), [now, zone])
  const preference = wrappedSeenKey(session, user.login)
  const version = `${preference}/${week.key}`
  const [dialog, setDialog] = useState<{ preference: string; at: number; Story: LoadedStory }>()
  const pending = useRef(false)
  const [opening, setOpening] = useState(false)
  const [failed, setFailed] = useState(false)
  const [seen, setSeen] = useState<string>()
  const subscribeSeen = useCallback((listener: () => void) => {
    const changed = (event: StorageEvent) => { if (event.key === preference || event.key === null) listener() }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }, [preference])
  const storedSeen = useSyncExternalStore(subscribeSeen, () => hasSeenWrapped(preference, week.key))
  const unread = seen !== version && !storedSeen
  const close = useCallback(() => setDialog(undefined), [setDialog])
  const opened = useCallback((key: string) => {
    noteSeenWrapped(preference, key)
    setSeen(`${preference}/${key}`)
  }, [preference, setSeen])
  const open = () => {
    if (pending.current) return
    pending.current = true
    setOpening(true)
    setFailed(false)
    const at = Date.now()
    void import('./WrappedStory').then((module) => setDialog({ preference, at, Story: module.default }))
      .catch(() => setFailed(true)).finally(() => { pending.current = false; setOpening(false) })
  }
  return <>
    <button className={`wrapped-entry${unread ? ' wrapped-entry-new' : ' wrapped-entry-replay'}`} type="button"
      lang="nl" aria-haspopup="dialog" aria-busy={opening} onClick={(event) => { event.currentTarget.focus(); open() }}>
      <span className="wrapped-entry-spark" aria-hidden="true">✷</span>
      <span className="wrapped-entry-copy">
        <strong>{unread ? copy.available : copy.revisit}</strong>
        {unread && <span>{copy.availableHint}</span>}
      </span>
      {unread && <span className="wrapped-entry-tag">{copy.new}</span>}
    </button>
    {opening && <div lang="nl"><Spinner label={copy.opening} /></div>}
    {failed && <p lang="nl" className="small muted" role="status">{copy.openingFailed}</p>}
    {dialog?.preference === preference && <dialog.Story login={user.login} workspace={workspace} entries={entries} timers={timers}
      now={dialog.at} zone={zone} verified={verified} waiting={waiting} onClose={close} onOpen={opened} />}
  </>
})
