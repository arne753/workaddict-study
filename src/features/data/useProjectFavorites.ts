import { useMemo } from 'react'
import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query'
import type { PersonalPreferences } from '../../storage/types'
import { useSessionData } from '../auth/AuthContext'
import { useErrorToast } from './useErrorText'
import { usePersonalPreferences } from './usePersonalPreferences'

type Change = { id: string; favorite: boolean }

export function useProjectFavorites() {
  const { adapter } = useSessionData()
  const client = useQueryClient()
  const errorToast = useErrorToast()
  const { key, preferences } = usePersonalPreferences({ refetchOnWindowFocus: 'always' })
  const mutationKey = [...key, 'favorite']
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
      const updated = client.setQueryData<PersonalPreferences>(key, (previous) => previous && { ...previous, favoriteProjectIds: ids })
      if (!updated) void client.invalidateQueries({ queryKey: key, exact: true })
    },
    onError: (error) => {
      errorToast(error)
      void client.invalidateQueries({ queryKey: key, exact: true })
    },
  })
  const ids = useMemo(() => {
    const result = new Set(preferences.data?.favoriteProjectIds)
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
