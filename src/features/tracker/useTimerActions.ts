import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useI18n } from '../../i18n'
import { useToast } from '../../components/Toasts'
import { useMyTimer, useStartTimer, useStopTimer, useTimerTransitionPending } from '../data/hooks'
import { useErrorToast } from '../data/useErrorText'
import { clearTimerDescription, descriptionForStop } from './useTimerDescription'

/** Start/stop with the user-facing feedback shared by the timer bar, header and entry list. */
export function useTimerActions(onStarted?: () => void) {
  const { t } = useI18n()
  const toast = useToast()
  const onError = useErrorToast()
  const client = useQueryClient()
  const timer = useMyTimer()
  // Feedback goes through the hooks, not mutate(): the caller may unmount before the write settles.
  const startTimer = useStartTimer({
    onSuccess: ({ stopped }) => {
      onStarted?.()
      if (stopped) toast.info(t('timer.previousStopped'))
    },
    onError,
  })
  const stop = useStopTimer({
    onSuccess: (entry) => {
      if (entry) clearTimerDescription(client, entry.id)
      toast.info(entry ? t('timer.saved') : t('timer.alreadyStopped'))
    },
    onError,
  })

  const timerId = timer?.id
  const stopTimerAt = useCallback((end: Date) => {
    if (timerId) stop(timerId, end, descriptionForStop(client, timerId))
  }, [stop, timerId, client])
  const stopTimer = useCallback(() => stopTimerAt(new Date()), [stopTimerAt])
  const busy = useTimerTransitionPending()

  return { timer, startTimer, stopTimer, stopTimerAt, busy }
}
