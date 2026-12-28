import { useI18n } from '../../i18n'
import { useRecoverTimerStop, useTimerStopState, useTimerTransitionPending } from '../data/hooks'
import { useSubmitTimerStop } from './useTimerActions'

export function TimerStopRecovery() {
  const submitStop = useSubmitTimerStop()
  const teamSubmit = useSubmitTimerStop(true)
  useRecoverTimerStop(submitStop)
  useRecoverTimerStop(teamSubmit, true)
  return null
}

export function TimerStopStatus() {
  return <><StopStatus team={false} /><StopStatus team /></>
}

function StopStatus({ team }: { team: boolean }) {
  const { t } = useI18n()
  const state = useTimerStopState(team)
  const submitStop = useSubmitTimerStop(team)
  const busy = useTimerTransitionPending()
  if (!state) return null
  return (
    <div className="card row wrap">
      {state.request.targetLogin && <strong>@{state.request.targetLogin}</strong>}
      {state.status === 'accepted' ? (
        <span role="status">{t('timer.stopAccepted')}</span>
      ) : state.status === 'pending' ? (
        <span role="status">{t('timer.stopping')}</span>
      ) : (
        <>
          {state.status === 'peer' ? <span role="status">{t(state.request.accepted ? 'timer.stopAccepted' : 'timer.stopping')}</span>
            : <span role="alert">{t(state.status === 'delayed' ? 'timer.stopDelayed' : 'timer.stopFailed')}</span>}
          <button className="btn" disabled={!team && busy} onClick={() => submitStop(state.request)}>
            {t('timer.retryStop')}
          </button>
        </>
      )}
    </div>
  )
}
