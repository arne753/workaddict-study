export const suggestionNameMax = 100
export const suggestionDescriptionMax = 1000
export const activeSuggestionLimit = 2
export const suggestionReactions = ['support', 'neutral', 'against'] as const
export type SuggestionReaction = (typeof suggestionReactions)[number]

export interface FeatureSuggestion {
  id: string
  name: string
  description: string
  author: string
  createdAt: string
  votes: Record<string, SuggestionReaction>
}

export function isSuggestionReaction(value: unknown): value is SuggestionReaction {
  return suggestionReactions.some((reaction) => reaction === value)
}

function netSupport({ votes }: FeatureSuggestion) {
  return Object.values(votes).reduce((score, vote) =>
    score + (vote === 'support' ? 1 : vote === 'against' ? -1 : 0), 0)
}

export function rankSuggestions(suggestions: readonly FeatureSuggestion[]) {
  const scored = suggestions.map((suggestion) => ({ suggestion, score: netSupport(suggestion) }))
  return scored.sort((a, b) => b.score - a.score ||
    Date.parse(a.suggestion.createdAt) - Date.parse(b.suggestion.createdAt) ||
    a.suggestion.id.localeCompare(b.suggestion.id, 'en')).map(({ suggestion }) => suggestion)
}
