import { skipToken, useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import type { RunningTimer, Workspace } from '../../domain/types'
import { useI18n } from '../../i18n'
import { useSessionData } from '../auth/AuthContext'
import { keys } from '../data/hooks'

export function useTimerTitle() {
  const { t } = useI18n()
  const { user, adapter } = useSessionData()
  const timers = useQuery<RunningTimer[]>({ queryKey: keys.timers, queryFn: skipToken, enabled: false }).data
  const workspace = useQuery<Workspace>({ queryKey: keys.workspace, queryFn: skipToken, enabled: false }).data
  const timer = timers?.find(({ login, id }) => login === user.login && id !== 'pending')
  const start = timer ? Date.parse(timer.start) : NaN
  const project = workspace?.projects.find(({ id }) => id === timer?.projectId)?.name ?? t('common.noProject')
  useEffect(() => {
    if (!Number.isFinite(start)) return
    const original = document.title
    const update = () => {
      const elapsed = Math.max(0, Math.floor((Date.now() - start) / 1000))
      const duration = [Math.floor(elapsed / 3600), Math.floor(elapsed / 60) % 60, elapsed % 60]
        .map((value) => String(value).padStart(2, '0')).join(':')
      const title = `${duration} — ${project} | Workaddict`
      if (document.title !== title) document.title = title
    }
    update()
    const interval = window.setInterval(update, 1000)
    document.addEventListener('visibilitychange', update)
    window.addEventListener('pageshow', update)
    window.addEventListener('focus', update)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('pageshow', update)
      window.removeEventListener('focus', update)
      document.title = original
    }
  }, [start, project, adapter])
}
