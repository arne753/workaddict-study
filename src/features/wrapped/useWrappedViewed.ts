import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { WRAPPED_RECOVERY_WEEK_ID, wrappedWeekId, type WrappedViews, type WrappedWeek } from '../../domain/wrappedWeek'
import type { PersonalPreferences } from '../../storage/types'
import { useSessionData } from '../auth/AuthContext'
import { keys } from '../data/hooks'
import { usePersonalPreferences } from '../data/usePersonalPreferences'
import { clearSyncedWrappedViews, localWrappedViews, noteSeenWrapped, queueWrappedView, wrappedLocalValue, wrappedPendingKey, wrappedSeenKey } from './seen'

export function useWrappedViewed(week: WrappedWeek) {
  const { adapter, session, user } = useSessionData()
  const client = useQueryClient()
  const sync = session.mode === 'github'
  const { key, preferences } = usePersonalPreferences({ enabled: sync, refetchOnMount: 'always', refetchOnWindowFocus: 'always' })
  const seenKey = wrappedSeenKey(session, user.login)
  const pendingKey = wrappedPendingKey(seenKey)
  const id = wrappedWeekId(week)
  const [opened, setOpened] = useState<{ key: string; views: WrappedViews }>()
  const [attempt, setAttempt] = useState(0)
  const tried = useRef<string | undefined>(undefined)
  const subscribe = useCallback((listener: () => void) => {
    const changed = (event: StorageEvent) => { if (event.key === seenKey || event.key === pendingKey || event.key === null) listener() }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }, [seenKey, pendingKey])
  const seen = useSyncExternalStore(subscribe, () => wrappedLocalValue(seenKey))
  const pending = useSyncExternalStore(subscribe, () => wrappedLocalValue(pendingKey))
  const local = useMemo(() => ({ ...localWrappedViews(seen, pending), ...(opened?.key === seenKey ? opened.views : {}) }),
    [seen, pending, seenKey, opened])
  const remote = preferences.data?.wrappedViews
  const missing = useMemo(() => Object.entries(local).filter(([weekId]) => weekId <= id &&
    (!remote || !Object.hasOwn(remote, weekId))).slice(0, 32), [local, remote, id])
  const { mutate, isPending, isError } = useMutation({
    mutationKey: [...key, 'wrapped'],
    scope: { id: JSON.stringify(key) },
    networkMode: 'always',
    mutationFn: (views: WrappedViews) => adapter.recordWrappedViews(views),
    onSuccess: async (views, submitted) => {
      await client.cancelQueries({ queryKey: key, exact: true })
      client.setQueryData<PersonalPreferences>(key, (previous) => previous && { ...previous, wrappedViews: { ...previous.wrappedViews, ...views } })
      if (Object.hasOwn(submitted, id) || Object.hasOwn(submitted, WRAPPED_RECOVERY_WEEK_ID)) {
        void client.invalidateQueries({ queryKey: keys.entriesAll, exact: true })
      }
    },
    onError: () => { void client.invalidateQueries({ queryKey: key, exact: true }) },
  })
  const retry = useCallback(() => setAttempt((value) => value + 1), [])
  useEffect(() => {
    if (!sync) return
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [retry, sync])
  useEffect(() => {
    if (!sync || !remote) return
    clearSyncedWrappedViews(pendingKey, remote)
    if (adapter.readOnly || isPending || preferences.isError || preferences.isFetching) return
    if (!missing.length) return
    const signature = JSON.stringify([seenKey, attempt, missing])
    if (tried.current === signature) return
    tried.current = signature
    mutate(Object.fromEntries(missing))
  }, [sync, remote, pendingKey, adapter, isPending, preferences.isError, preferences.isFetching, missing, seenKey, attempt, mutate])

  const noteOpened = useCallback((recap: WrappedWeek) => {
    const recapId = wrappedWeekId(recap)
    const currentLocal = localWrappedViews(wrappedLocalValue(seenKey), wrappedLocalValue(pendingKey))
    if (Object.hasOwn(local, recapId) || Object.hasOwn(currentLocal, recapId) || (remote && Object.hasOwn(remote, recapId))) return
    const at = new Date(Date.now()).toISOString()
    if (sync) queueWrappedView(pendingKey, recapId, at)
    noteSeenWrapped(seenKey, recap.key)
    setOpened((previous) => ({ key: seenKey, views: { ...(previous?.key === seenKey ? previous.views : {}), [recapId]: at } }))
  }, [local, remote, seenKey, pendingKey, sync])
  const locallySeen = Object.hasOwn(local, id)
  const remoteSeen = !!remote && Object.hasOwn(remote, id)
  const unread = !locallySeen && !remoteSeen && (!sync || (!!remote && !preferences.isError && !preferences.isFetching))
  const syncFailed = sync && missing.length > 0 && !isPending && (isError || preferences.isError || remote === null)
  const viewed = sync ? remoteSeen : locallySeen
  const { refetch } = preferences
  return useMemo(() => ({ seenKey, unread, sync, syncFailed, viewed, noteOpened,
    retry: () => { void refetch().then(retry) } }), [seenKey, unread, sync, syncFailed, viewed, noteOpened, refetch, retry])
}
