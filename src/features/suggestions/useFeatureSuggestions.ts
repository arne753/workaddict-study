import { useMemo } from 'react'
import { useMutationState, useQuery, type MutationState } from '@tanstack/react-query'
import { rankSuggestions, type SuggestionReaction } from '../../domain/featureSuggestions'
import { useSessionData } from '../auth/AuthContext'
import { keys } from '../data/hooks'
import type { FeatureSuggestionsSnapshot } from '../../storage'

export type SuggestionAction =
  | { kind: 'add'; name: string; description: string }
  | { kind: 'vote'; id: string; vote: SuggestionReaction | null }
  | { kind: 'complete' | 'delete'; id: string }

export const featureSuggestionMutationKey = ['feature-suggestion-action'] as const

export function useFeatureSuggestions(enabled: boolean) {
  const { user, adapter } = useSessionData()
  const login = user.login.toLowerCase()
  const { data, isError } = useQuery({
    queryKey: keys.featureSuggestions,
    queryFn: ({ signal }) => {
      // Reading the signal lets TanStack discard an in-flight result superseded by a mutation.
      signal.throwIfAborted()
      return adapter.getFeatureSuggestions(true)
    },
    enabled,
    // Every successful read replaces the snapshot, including a retry with identical contents.
    structuralSharing: false,
    staleTime: Infinity,
    networkMode: 'always',
    retry: false,
  })
  const mutations = useMutationState({
    filters: { mutationKey: featureSuggestionMutationKey, exact: true },
    select: ({ state }) => state as MutationState<FeatureSuggestionsSnapshot | undefined, Error, SuggestionAction>,
  })
  const busy = mutations.some(({ status }) => status === 'pending')
  const { items, unansweredCount } = useMemo(() => {
    const votesInFlight = new Map<string, SuggestionReaction | null>()
    for (const mutation of mutations) {
      const action = mutation.variables
      // Keep a saved vote if the same pre-refresh snapshot is still displayed after the write.
      if (action?.kind === 'vote' && (mutation.status === 'pending' ||
          (mutation.status === 'success' && mutation.data === data))) votesInFlight.set(action.id, action.vote)
    }
    const active = (data?.active ?? []).map((item) => {
      const vote = votesInFlight.get(item.id)
      if (vote === undefined) return item
      const votes = { ...item.votes }
      if (vote === null) delete votes[login]
      else votes[login] = vote
      return { ...item, votes }
    })
    const unanswered = []
    const other = []
    for (const suggestion of rankSuggestions(active)) {
      const own = suggestion.author.toLowerCase() === login
      const vote = Object.hasOwn(suggestion.votes, login) ? suggestion.votes[login] ?? null : null
      const item = { suggestion, own, vote, unanswered: !own && vote === null }
      if (item.unanswered) unanswered.push(item)
      else other.push(item)
    }
    return { items: [...unanswered, ...other], unansweredCount: unanswered.length }
  }, [data, mutations, login])

  return { items, unansweredCount, loaded: data !== undefined, isError, busy }
}
