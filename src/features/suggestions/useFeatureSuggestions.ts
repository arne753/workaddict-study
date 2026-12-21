import { useMemo } from 'react'
import { useMutationState, useQuery } from '@tanstack/react-query'
import { rankSuggestions, type SuggestionReaction } from '../../domain/featureSuggestions'
import { useSessionData } from '../auth/AuthContext'
import { keys } from '../data/hooks'
import type { FeatureSuggestionsSnapshot } from '../../storage'

export type SuggestionAction =
  | { kind: 'add'; name: string; description: string }
  | { kind: 'vote'; id: string; vote: SuggestionReaction | null }
  | { kind: 'complete' | 'delete'; id: string }

export const featureSuggestionMutationKey = ['feature-suggestion-action'] as const

export interface FeatureSuggestionsBoard extends FeatureSuggestionsSnapshot {
  savedVotes?: Record<string, SuggestionReaction | null>
}

export function useFeatureSuggestions(enabled: boolean) {
  const { user, adapter } = useSessionData()
  const login = user.login.toLowerCase()
  const { data, isError } = useQuery<FeatureSuggestionsBoard>({
    queryKey: keys.featureSuggestions,
    queryFn: ({ signal }) => {
      // Reading the signal lets TanStack discard an in-flight result superseded by a mutation.
      signal.throwIfAborted()
      return adapter.getFeatureSuggestions(true)
    },
    enabled,
    staleTime: Infinity,
    networkMode: 'always',
    retry: false,
  })
  const mutations = useMutationState({
    filters: { mutationKey: featureSuggestionMutationKey, exact: true, status: 'pending' },
    select: ({ state }) => state.variables as SuggestionAction,
  })
  const { items, unansweredCount } = useMemo(() => {
    const changedVotes = new Map(Object.entries(data?.savedVotes ?? {}))
    for (const action of mutations) {
      if (action.kind === 'vote') changedVotes.set(action.id, action.vote)
    }
    const active = (data?.active ?? []).map((item) => {
      const vote = changedVotes.get(item.id)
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

  return { items, unansweredCount, loaded: data !== undefined, isError, busy: mutations.length > 0 }
}
