import { formatDistanceStrict } from 'date-fns'
import { isSameDay } from '../../domain/zoned'
import { useEffect, useState } from 'react'
import { Modal } from '../../components/Modal'
import { useI18n } from '../../i18n'
import { useSessionData } from '../auth/AuthContext'
import { useMyTimer, useTimers } from '../data/hooks'
import { presenceSnapshot, type PresenceSnapshot } from './presence'
import {
  closedTimerSince,
  keepTimerRunning,
  readTimerDevice,
  timerDeviceKey,
  useStopOnClose,
} from './stopOnClose'
import { useTimerActions } from './useTimerActions'

/** Snapshots already checked: the question is asked at most once per page load. */
const checked = new WeakSet<Promise<PresenceSnapshot>>()

/**
 * Asks what to do with the own timer when this device was left with it running
 * ("Stop timer when I close the page", design D1–D4 of `timer-feedback`).
 */
export function StopOnClosePrompt({
  presence = presenceSnapshot(),
}: {
  presence?: Promise<PresenceSnapshot> | null
}) {
  const { t, locale, time: fmtTime, dateTime } = useI18n()
  const { session, adapter } = useSessionData()
  const loaded = useTimers().isSuccess
  const timer = useMyTimer()
  const enabled = useStopOnClose()
  const { stopTimerAt, busy } = useTimerActions()
  const [closed, setClosed] = useState<{ timerId: string; since: number } | null>(null)

  useEffect(() => {
    if (!presence || !loaded || checked.has(presence)) return
    checked.add(presence)
    void presence.then((p) => {
      const since = closedTimerSince({
        enabled,
        demo: session.mode === 'demo',
        readOnly: adapter.readOnly,
        timer,
        device: readTimerDevice(timerDeviceKey(session)),
        lastAlive: p.lastAlive,
        othersOpen: p.othersOpen,
        reloaded: p.reloaded,
        now: Date.now(),
      })
      if (timer && since !== null) setClosed({ timerId: timer.id, since })
    })
  }, [presence, loaded, enabled, session, adapter.readOnly, timer])

  if (!closed || timer?.id !== closed.timerId || busy) return null
  const { since } = closed

  const now = new Date()
  const time = isSameDay(since, now) ? fmtTime(since) : dateTime(since)
  const close = () => setClosed(null)

  return (
    <Modal title={t('closeStop.title')} onClose={close} dismissible={false}>
      <p>
        {t('closeStop.message', {
          description: timer.description || t('common.noDescription'),
          time,
          ago: formatDistanceStrict(since, now, { locale }),
        })}
      </p>
      <div className="modal-actions">
        <button
          className="btn"
          data-autofocus-skip
          onClick={() => {
            keepTimerRunning(timerDeviceKey(session), timer.id)
            close()
          }}
        >
          {t('closeStop.keep')}
        </button>
        <button
          className="btn"
          data-autofocus-skip
          onClick={() => {
            stopTimerAt(new Date(), timer)
            close()
          }}
        >
          {t('closeStop.stopNow')}
        </button>
        <button
          className="btn btn-primary"
          onClick={() => {
            stopTimerAt(new Date(since), timer)
            close()
          }}
        >
          {t('closeStop.stopAt', { time: fmtTime(since) })}
        </button>
      </div>
    </Modal>
  )
}
