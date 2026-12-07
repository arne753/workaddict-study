import { useMemo } from 'react'
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSessionData } from '../auth/AuthContext'
import { keys } from './hooks'
import { useErrorToast } from './useErrorText'

type Change = { id: string; favorite: boolean }

export function useProjectFavorites() {
  const { adapter, session, user } = useSessionData()
  const client = useQueryClient()
  const errorToast = useErrorToast()
  const workspace = session.mode === 'github' ? [session.repo.toLowerCase(), session.branch] : ['demo']
  const key = [...keys.projectFavorites, ...workspace, user.login.toLowerCase()]
  const mutationKey = [...key, 'change']
  const preferences = useQuery({
    queryKey: key,
    queryFn: () => adapter.getProjectFavorites(),
    staleTime: 30_000,
    refetchOnWindowFocus: 'always',
    retry: false,
  })
  const pending = useMutationState<Change>({
    filters: { mutationKey, exact: true, status: 'pending' },
    select: (mutation) => mutation.state.variables as Change,
  })
  const { mutate } = useMutation({
    mutationKey,
    scope: { id: JSON.stringify(key) },
    mutationFn: ({ id, favorite }: Change) => adapter.setProjectFavorite(id, favorite),
    onMutate: () => client.cancelQueries({ queryKey: key, exact: true }),
    onSuccess: async (ids) => {
      await client.cancelQueries({ queryKey: key, exact: true })
      client.setQueryData(key, ids)
    },
    onError: (error) => {
      errorToast(error)
      void client.invalidateQueries({ queryKey: key, exact: true })
    },
  })
  const ids = useMemo(() => {
    const result = new Set(preferences.data)
    for (const change of pending) {
      if (change.favorite) result.add(change.id)
      else result.delete(change.id)
    }
    return result
  }, [preferences.data, pending])
  const pendingIds = useMemo(() => new Set(pending.map(({ id }) => id)), [pending])
  return {
    ids,
    pendingIds,
    loaded: preferences.data !== undefined,
    loadFailed: preferences.isError,
    retry: () => void preferences.refetch(),
    readOnly: adapter.readOnly,
    toggle: (id: string) => mutate({ id, favorite: !ids.has(id) }),
  }
}
