export const WRAPPED_AWARDS = ['grinder', 'comeback', 'peakDay', 'earlyBird', 'nightOwl', 'recordBreaker',
  'weekendWarrior', 'marathon', 'focusser', 'podiumKing', 'runnerUp', 'specialist', 'babbelaar', 'nineToFive', 'doorzetter'] as const
export type WrappedAwardId = typeof WRAPPED_AWARDS[number]

export const FIRST_WORDS_AND_DOORZETTER_WEEK_ID = '2026-W51'
export const FIRST_OVERNIGHT_NIGHT_OWL_WEEK_ID = '2026-W52'

// Append a new version with a future first week. Never modify a published version.
export const awardPools = [
  { firstWeek: '2026-W53', version: 1, categories: ['nineToFive'] },
  { firstWeek: '2027-W01', version: 2, categories: ['babbelaar', 'nineToFive'] },
] as const satisfies readonly { firstWeek: string; version: number; categories: readonly WrappedAwardId[] }[]

export function poolAward(weekId: string, workspaceId = 'demo') {
  const pool = [...awardPools].reverse().find(item => weekId >= item.firstWeek)
  if (!pool) return 'babbelaar'
  // FNV-1a with a final avalanche so neighboring week IDs can repeat or switch.
  const key = JSON.stringify([workspaceId, weekId, pool.version])
  let hash = 0x811c9dc5
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193)
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b)
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35)
  return pool.categories[Math.floor(((hash ^ (hash >>> 16)) >>> 0) / 2 ** 32 * pool.categories.length)]!
}
