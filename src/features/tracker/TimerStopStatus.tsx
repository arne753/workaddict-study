import { useI18n } from '../../i18n'
import { useRecoverTimerStop, useTimerStopState, useTimerTransitionPending } from '../data/hooks'
import { useSubmitTimerStop } from './useTimerActions'

export function TimerStopRecovery() {
  const submitStop = useSubmitTimerStop()
  useRecoverTimerStop(submitStop)
  return null
}

export function TimerStopStatus() {
  const { t } = useI18n()
  const state = useTimerStopState()
  const submitStop = useSubmitTimerStop()
  const busy = useTimerTransitionPending()
  if (!state) return null
  return (
    <div className="card row wrap">
      {state.status === 'pending' ? (
        <span role="status">{t('timer.stopping')}</span>
      ) : (
        <>
          <span role="alert">{t('timer.stopFailed')}</span>
          <button className="btn" disabled={busy} onClick={() => submitStop(state.request)}>
            {t('timer.retryStop')}
          </button>
        </>
      )}
    </div>
  )
}
