import { QueryClientProvider } from '@tanstack/react-query'
import { useLayoutEffect, useState, type ReactNode } from 'react'
import { useAuth } from '../features/auth/AuthContext'
import { reportError } from '../features/auth/authEvents'
import type { StorageAdapter } from '../storage'
import { watchCloud } from '../features/data/cloud'
import { appQueryClient } from './queryClient'

const scopeIds = new WeakMap<StorageAdapter, number>()
let lastId = 0

function scopeId(adapter: StorageAdapter) {
  const existing = scopeIds.get(adapter)
  if (existing !== undefined) return existing
  const id = ++lastId
  scopeIds.set(adapter, id)
  return id
}

function IsolatedQueries({ adapter, children }: { adapter: StorageAdapter; children: ReactNode }) {
  const [scope] = useState(() => {
    let active = false
    return { client: appQueryClient((error) => { if (active) reportError(error, adapter) }),
      setActive: (enabled: boolean) => { active = enabled } }
  })
  useLayoutEffect(() => {
    scope.setActive(true)
    const unsubscribe = watchCloud(adapter, scope.client)
    return () => { unsubscribe?.(); scope.setActive(false) }
  }, [scope, adapter])
  return <QueryClientProvider client={scope.client}>{children}</QueryClientProvider>
}

export function SessionQueries({ children }: { children: ReactNode }) {
  const { state } = useAuth()
  return state.status === 'ready'
    ? <IsolatedQueries key={scopeId(state.adapter)} adapter={state.adapter}>{children}</IsolatedQueries>
    : children
}
