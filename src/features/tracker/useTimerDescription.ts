import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useSyncExternalStore, type ChangeEvent, type KeyboardEvent } from 'react'
import type { RunningTimer } from '../../domain/types'
import { StorageError } from '../../storage'
import { keys, useUpdateTimer } from '../data/hooks'
import { useErrorText } from '../data/useErrorText'

type Submission = { id: number; value: string }
type Draft = { draft?: string; pending?: Submission; failed?: string; error?: string }
const EMPTY: Draft = {}
let submissionId = 0

function createDraftStore() {
  const drafts = new Map<string, Draft>()
  const listeners = new Set<() => void>()
  return {
    read: (id: string) => drafts.get(id) ?? EMPTY,
    write(id: string, value: Draft) {
      if (value.draft !== undefined || value.pending || value.failed !== undefined) drafts.set(id, value)
      else drafts.delete(id)
      for (const listener of listeners) listener()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

const stores = new WeakMap<QueryClient, ReturnType<typeof createDraftStore>>()
function draftStore(client: QueryClient) {
  let store = stores.get(client)
  if (!store) {
    store = createDraftStore()
    stores.set(client, store)
  }
  return store
}

export function descriptionForStop(client: QueryClient, id: string) {
  const state = draftStore(client).read(id)
  return (state.draft ?? state.pending?.value ?? state.failed)?.trim()
}

export function clearTimerDescription(client: QueryClient, id: string) {
  draftStore(client).write(id, EMPTY)
}

export function useTimerDescription(timer: RunningTimer | null) {
  const client = useQueryClient()
  const id = timer?.id ?? ''
  const store = draftStore(client)
  const read = () => store.read(id)
  const state = useSyncExternalStore(store.subscribe, read, read)
  const update = useUpdateTimer(timer?.id)
  const errorText = useErrorText()
  const change = (draft: string) => store.write(id, { pending: read().pending, draft })

  const cancel = () => store.write(id, { pending: read().pending })

  const save = (retry: boolean) => {
    if (!timer || timer.id === 'pending') return
    const current = read()
    const raw = current.draft ?? (retry ? current.failed : undefined)
    if (raw === undefined) return
    const value = raw.trim()
    const confirmed = client.getQueryData<RunningTimer[]>(keys.timers)?.find((item) => item.id === timer.id)
    if (value === (current.pending?.value ?? confirmed?.description ?? timer.description)) {
      cancel()
      return
    }
    const submission = ++submissionId
    store.write(id, { pending: { id: submission, value } })
    const settle = (next: (previous: Draft) => Draft) => {
      const previous = read()
      if (previous.pending?.id === submission) store.write(id, next(previous))
    }
    void update.mutateAsync({ description: value }).then((updated) => {
      if (!updated) throw new StorageError('conflict')
      settle((previous) => ({ draft: previous.draft }))
    }).catch((error: unknown) => {
      settle((previous) => ({ draft: previous.draft, failed: value, error: errorText(error) }))
    })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      save(true)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      cancel()
    }
  }

  return {
    input: { value: state.draft ?? state.pending?.value ?? state.failed ?? timer?.description ?? '',
      onChange: (event: ChangeEvent<HTMLInputElement>) => change(event.target.value),
      onBlur: () => save(false), onKeyDown, 'aria-busy': !!state.pending, 'aria-invalid': !!state.error },
    savePendingEdit: () => save(false),
    saving: !!state.pending,
    error: state.error,
  }
}
