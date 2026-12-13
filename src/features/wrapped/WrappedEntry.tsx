import { memo, Suspense, useCallback, useMemo, useState } from 'react'
import { lazyWithReload } from '../../app/lazyPage'
import { Spinner } from '../../components/bits'
import type { RunningTimer, TimeEntry, Workspace } from '../../domain/types'
import { completedStudyWeek } from '../../domain/wrappedWeek'
import { useI18n } from '../../i18n'
import { useSessionData } from '../auth/AuthContext'
import { hasSeenWrapped, noteSeenWrapped, wrappedSeenKey } from './seen'
import './wrappedEntry.css'

const WrappedStory = lazyWithReload(() => import('./WrappedStory'))

export default memo(function WrappedEntry({ today, zone, workspace, entries, timers, verified, waiting }: {
  today: number; zone: string; workspace: Workspace; entries: readonly TimeEntry[] | undefined
  timers: readonly RunningTimer[] | undefined; verified: boolean; waiting: boolean
}) {
  const { t } = useI18n()
  const { session, user } = useSessionData()
  const week = useMemo(() => completedStudyWeek(today, zone), [today, zone])
  const preference = wrappedSeenKey(session, user.login)
  const version = `${preference}/${week.key}`
  const [dialog, setDialog] = useState<{ preference: string; at: number }>()
  const [seen, setSeen] = useState<string>()
  const unread = seen !== version && !hasSeenWrapped(preference, week.key)
  const close = useCallback(() => setDialog(undefined), [])
  const opened = useCallback((key: string) => {
    noteSeenWrapped(preference, key)
    setSeen(`${preference}/${key}`)
  }, [preference])
  return <>
    <button className={`wrapped-entry${unread ? ' wrapped-entry-new' : ' wrapped-entry-replay'}`} type="button"
      aria-haspopup="dialog" onClick={(event) => { event.currentTarget.focus(); setDialog({ preference, at: Date.now() }) }}>
      <span className="wrapped-entry-spark" aria-hidden="true">✷</span>
      <span className="wrapped-entry-copy">
        <strong>{t(unread ? 'wrapped.available' : 'wrapped.revisit')}</strong>
        {unread && <span>{t('wrapped.availableHint')}</span>}
      </span>
      {unread && <span className="wrapped-entry-tag">{t('wrapped.new')}</span>}
    </button>
    {dialog?.preference === preference && <Suspense fallback={<Spinner label={t('wrapped.opening')} />}>
      <WrappedStory login={user.login} workspace={workspace} entries={entries} timers={timers} now={dialog.at} zone={zone}
        verified={verified} waiting={waiting} onClose={close} onOpen={opened} />
    </Suspense>}
  </>
})
