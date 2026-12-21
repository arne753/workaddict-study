import { useMemo } from 'react'
import { useMutationState, useQuery } from '@tanstack/react-query'
import { rankSuggestions, type SuggestionReaction } from '../../domain/featureSuggestions'
import { useSessionData } from '../auth/AuthContext'
import { keys } from '../data/hooks'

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
    staleTime: Infinity,
    networkMode: 'always',
    retry: false,
  })
  const action = useMutationState({
    filters: { mutationKey: featureSuggestionMutationKey, exact: true, status: 'pending' },
    select: (mutation) => mutation.state.variables as SuggestionAction,
  }).at(-1)
  const { items, unansweredCount } = useMemo(() => {
    // Keep the pending vote in the view. The branch snapshot remains authoritative on settlement.
    const active = (data?.active ?? []).map((item) => {
      if (action?.kind !== 'vote' || action.id !== item.id) return item
      const votes = { ...item.votes }
      if (action.vote === null) delete votes[login]
      else votes[login] = action.vote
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
  }, [data, action, login])

  return { items, unansweredCount, loaded: data !== undefined, isError }
}
