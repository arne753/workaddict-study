import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useI18n } from '../../i18n'
import { useToast } from '../../components/Toasts'
import { newId } from '../../domain/ids'
import type { TimerStopEdits } from '../../storage/types'
import { useMyTimer, useStartTimer, useStopTimer, useTimerStopState, useTimerTransitionPending } from '../data/hooks'
import { useErrorToast } from '../data/useErrorText'
import { useSessionData } from '../auth/AuthContext'
import { clearTimerDescription, descriptionForStop } from './useTimerDescription'

export function useSubmitTimerStop(team = false) {
  const { t } = useI18n()
  const toast = useToast()
  const onError = useErrorToast()
  const client = useQueryClient()
  return useStopTimer({
    onSynced: (id) => {
      if (!team) clearTimerDescription(client, id)
      toast.info(t('timer.saved'))
    },
    onSuccess: (entry) => {
      if (entry) clearTimerDescription(client, entry.id)
      toast.info(entry ? t('timer.saved') : t('timer.noLongerRunning'))
    },
    onError,
  }, team)
}

/** Start/stop with feedback that survives navigation away from the calling button. */
export function useTimerActions(onStarted?: () => void) {
  const { t } = useI18n()
  const toast = useToast()
  const onError = useErrorToast()
  const client = useQueryClient()
  const { adapter } = useSessionData()
  const timer = useMyTimer()
  const startTimer = useStartTimer({
    onSuccess: ({ stopped }) => {
      onStarted?.()
      if (stopped) toast.info(t('timer.previousStopped'))
    },
    onError,
  })
  const stop = useSubmitTimerStop()

  const stopTimerAt = useCallback((end: Date, target = timer, edits?: TimerStopEdits) => {
    if (target) stop({
      id: newId(),
      timerId: target.id,
      start: target.start,
      end: end.toISOString(),
      observedVersion: adapter.getObservedTimerVersion?.({ login: target.login, timerId: target.id }),
      description: descriptionForStop(client, target.id),
      edits,
    }, edits !== undefined)
  }, [adapter, stop, timer, client])
  const stopTimer = useCallback(() => stopTimerAt(new Date()), [stopTimerAt])
  const busy = useTimerTransitionPending()

  const unresolved = !!useTimerStopState()
  return { timer, startTimer, stopTimer, stopTimerAt, busy, unresolved }
}
