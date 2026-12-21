import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { requiresVerifiedWrappedView, WRAPPED_REISSUE_WEEK, wrappedWeekId, type WrappedOpeningProof, type WrappedViews, type WrappedWeek } from '../../domain/wrappedWeek'
import type { PersonalPreferences } from '../../storage/types'
import { useSessionData } from '../auth/AuthContext'
import { keys } from '../data/hooks'
import { usePersonalPreferences } from '../data/usePersonalPreferences'
import { clearSyncedVerifiedOpenings, clearSyncedWrappedViews, localWrappedViews, noteSeenWrapped, pendingVerifiedOpenings, queueWrappedView, saveVerifiedOpening, wrappedLocalValue, wrappedPendingKey, wrappedSeenKey, wrappedVerifiedKey, type PendingWrappedOpening } from './seen'

const EMPTY_VIEWS: WrappedViews = {}

export function useWrappedViewed(week: WrappedWeek) {
  const { adapter, session, user } = useSessionData()
  const client = useQueryClient()
  const sync = session.mode === 'github'
  const { key, preferences } = usePersonalPreferences({ enabled: sync, refetchOnMount: 'always', refetchOnWindowFocus: 'always' })
  const seenKey = wrappedSeenKey(session, user.login)
  const pendingKey = wrappedPendingKey(seenKey)
  const verifiedKey = wrappedVerifiedKey(seenKey)
  const id = wrappedWeekId(week)
  const [opened, setOpened] = useState<{ key: string; views: WrappedViews }>()
  const [verifiedOpened, setVerifiedOpened] = useState<{ key: string; openings: Record<string, PendingWrappedOpening> }>()
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set())
  const tried = useRef(new Set<string>())
  const subscribe = useCallback((listener: () => void) => {
    const changed = (event: StorageEvent) => {
      if (event.key === seenKey || event.key === pendingKey || event.key === verifiedKey || event.key === null) listener()
    }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }, [seenKey, pendingKey, verifiedKey])
  const seen = useSyncExternalStore(subscribe, () => wrappedLocalValue(seenKey))
  const pending = useSyncExternalStore(subscribe, () => wrappedLocalValue(pendingKey))
  const verified = useSyncExternalStore(subscribe, () => wrappedLocalValue(verifiedKey))
  const local = useMemo(() => ({
    ...Object.fromEntries(Object.entries(localWrappedViews(seen, pending)).filter(([weekId]) => !requiresVerifiedWrappedView(weekId))),
    ...(opened?.key === seenKey ? opened.views : {}),
  }), [seen, pending, seenKey, opened])
  const localVerified = useMemo(() => ({ ...(verifiedOpened?.key === verifiedKey ? verifiedOpened.openings : {}),
    ...pendingVerifiedOpenings(verified) }), [verified, verifiedKey, verifiedOpened])
  const remote = preferences.data?.wrappedViews
  const remoteVerified = preferences.data && (preferences.data.verifiedWrappedViews === undefined ? EMPTY_VIEWS : preferences.data.verifiedWrappedViews)
  const missing = useMemo(() => Object.entries(local).filter(([weekId]) => weekId <= id &&
    (!remote || !Object.hasOwn(remote, weekId))).slice(0, 32), [local, remote, id])
  const missingVerified = useMemo(() => Object.entries(localVerified).filter(([weekId]) => weekId <= id &&
    (!remoteVerified || !Object.hasOwn(remoteVerified, weekId))), [localVerified, remoteVerified, id])
  const signature = useCallback((batch: unknown) => JSON.stringify([seenKey, attempt, batch]), [seenKey, attempt])
  const { mutate, isPending, isError } = useMutation({
    mutationKey: [...key, 'wrapped'],
    scope: { id: JSON.stringify(key) },
    networkMode: 'always',
    mutationFn: ({ views, proof }: { views: WrappedViews; proof?: WrappedOpeningProof }) => adapter.recordWrappedViews(views, proof),
    onSuccess: async (views, submitted) => {
      await client.cancelQueries({ queryKey: key, exact: true })
      const field = submitted.proof ? 'verifiedWrappedViews' : 'wrappedViews'
      client.setQueryData<PersonalPreferences>(key, (previous) => previous && { ...previous, [field]: { ...previous[field], ...views } })
      setFailed((previous) => new Set([...previous].filter((weekId) => !Object.hasOwn(views, weekId))))
      if (submitted.proof || Object.hasOwn(submitted.views, id)) {
        void client.invalidateQueries({ queryKey: keys.entriesAll, exact: true })
      }
    },
    onError: (_error, submitted) => {
      setFailed((previous) => new Set([...previous, ...Object.keys(submitted.views)]))
      void client.invalidateQueries({ queryKey: key, exact: true })
      if (submitted.proof) void client.invalidateQueries({ queryKey: keys.entriesAll, exact: true })
    },
  })
  const retry = useCallback(() => setAttempt((value) => value + 1), [])
  useEffect(() => {
    if (!sync) return
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [retry, sync])
  useEffect(() => {
    if (!sync) return
    if (remote) clearSyncedWrappedViews(pendingKey, remote)
    if (remoteVerified) clearSyncedVerifiedOpenings(verifiedKey, remoteVerified)
    if (adapter.readOnly || isPending || preferences.isError || preferences.isFetching) return
    const fresh = remoteVerified && missingVerified.find((record) => !tried.current.has(signature(record)))
    if (fresh) {
      const [weekId, opening] = fresh
      tried.current.add(signature(fresh))
      mutate({ views: { [weekId]: opening.at }, proof: opening.proof })
    } else if (remote && missing.length && !tried.current.has(signature(missing))) {
      tried.current.add(signature(missing))
      mutate({ views: Object.fromEntries(missing) })
    }
  }, [sync, remote, remoteVerified, pendingKey, verifiedKey, adapter, isPending, preferences.isError, preferences.isFetching, missing, missingVerified, signature, mutate])

  const noteOpened = useCallback((recap: WrappedWeek, proof: WrappedOpeningProof) => {
    const recapId = wrappedWeekId(recap)
    const at = new Date(Date.now()).toISOString()
    if (requiresVerifiedWrappedView(recapId)) {
      if (remoteVerified && Object.hasOwn(remoteVerified, recapId)) return
      const current = pendingVerifiedOpenings(wrappedLocalValue(verifiedKey))[recapId] ?? localVerified[recapId]
      if (current && JSON.stringify(current.proof) === JSON.stringify(proof)) return
      const opening = { at, proof }
      saveVerifiedOpening(verifiedKey, recapId, opening)
      setVerifiedOpened((previous) => ({ key: verifiedKey, openings: {
        ...(previous?.key === verifiedKey ? previous.openings : {}), [recapId]: opening,
      } }))
      return
    }
    const currentLocal = localWrappedViews(wrappedLocalValue(seenKey), wrappedLocalValue(pendingKey))
    if (Object.hasOwn(local, recapId) || Object.hasOwn(currentLocal, recapId) || (remote && Object.hasOwn(remote, recapId))) return
    if (sync) queueWrappedView(pendingKey, recapId, at)
    noteSeenWrapped(seenKey, recap.key)
    setOpened((previous) => ({ key: seenKey, views: { ...(previous?.key === seenKey ? previous.views : {}), [recapId]: at } }))
  }, [local, localVerified, remote, remoteVerified, seenKey, pendingKey, verifiedKey, sync])
  const releaseViews = requiresVerifiedWrappedView(id) ? remoteVerified : remote
  const viewed = sync ? !!releaseViews && Object.hasOwn(releaseViews, id)
    : Object.hasOwn(requiresVerifiedWrappedView(id) ? localVerified : local, id)
  const reissueUnopened = id >= WRAPPED_REISSUE_WEEK && (sync
    ? !!remoteVerified && !Object.hasOwn(remoteVerified, WRAPPED_REISSUE_WEEK)
    : !Object.hasOwn(localVerified, WRAPPED_REISSUE_WEEK))
  const entryWeekId = reissueUnopened ? WRAPPED_REISSUE_WEEK : id
  const unread = (reissueUnopened || (!viewed && !Object.hasOwn(local, id))) &&
    (!sync || (!!releaseViews && !preferences.isError))
  const remainingFailed = missingVerified.some(([weekId]) => failed.has(weekId)) || missing.some(([weekId]) => failed.has(weekId))
  const syncFailed = sync && (missing.length > 0 || missingVerified.length > 0) && !isPending &&
    (remainingFailed || isError || preferences.isError || releaseViews === null || adapter.readOnly)
  const { refetch } = preferences
  return useMemo(() => ({ seenKey, entryWeekId, unread, sync, syncFailed, viewed, noteOpened,
    retry: () => { void refetch().then(retry) } }), [seenKey, entryWeekId, unread, sync, syncFailed, viewed, noteOpened, refetch, retry])
}
