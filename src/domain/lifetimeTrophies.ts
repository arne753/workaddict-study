import type { WrappedTrophyAward } from './weeklyWrapped'
import { awardPools, FIRST_WORDS_AND_DOORZETTER_WEEK_ID, WRAPPED_AWARDS, type WrappedAwardId } from './wrappedAwardIds'

export type WrappedAwardLedger = Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>
export type BabbelaarWordConfirmations = Readonly<Record<string, readonly string[]>>
export type LifetimeTrophyCounts = ReadonlyMap<WrappedAwardId, number>
const knownAwards = new Set<string>(WRAPPED_AWARDS)

export function addWrappedAwards(ledger: WrappedAwardLedger, weekId: string, awards: readonly WrappedTrophyAward[]): WrappedAwardLedger {
  const original = ledger[weekId] ?? {}
  let week = original
  for (const { id, winner } of awards) {
    const login = winner.login.toLowerCase()
    const categories = (Object.hasOwn(week, login) ? week[login] : undefined) ?? []
    if (categories.includes(id)) continue
    week = { ...week, [login]: [...categories, id] }
  }
  return week === original ? ledger : { ...ledger, [weekId]: week }
}

// Word-based wins are stored separately so each release only reads the results of its own rule.
export function confirmedWrappedAwards(ledger: WrappedAwardLedger, babbelaarWords: BabbelaarWordConfirmations): WrappedAwardLedger {
  return confirmedAwardsForRule(ledger, babbelaarWords, 'babbelaar', FIRST_WORDS_AND_DOORZETTER_WEEK_ID)
}

export function confirmedAwardsForRule(ledger: WrappedAwardLedger, winners: Readonly<Record<string, readonly string[]>>,
  award: WrappedAwardId, firstWeekId: string): WrappedAwardLedger {
  let confirmed = ledger
  for (const [weekId, week] of Object.entries(ledger)) {
    if (weekId < firstWeekId) continue
    let updated = week
    for (const [login, categories] of Object.entries(week)) {
      if (categories.includes(award)) {
        updated = { ...updated, [login]: categories.filter((id) => id !== award) }
      }
    }
    if (updated !== week) confirmed = { ...confirmed, [weekId]: updated }
  }
  for (const [weekId, logins] of Object.entries(winners)) {
    if (weekId < firstWeekId) continue
    const week = { ...confirmed[weekId] }
    for (const login of logins) {
      const categories = Object.hasOwn(week, login) ? week[login] : undefined
      week[login] = [...(categories ?? []), award]
    }
    confirmed = { ...confirmed, [weekId]: week }
  }
  return confirmed
}

export function lifetimeTrophyCounts(ledger: WrappedAwardLedger, latest: string) {
  const totals = new Map<string, Map<WrappedAwardId, number>>()
  for (const [weekId, week] of Object.entries(ledger)) {
    if (weekId > latest) continue
    for (const [member, awards] of Object.entries(week)) {
      const login = member.toLowerCase()
      for (const category of new Set(awards)) {
        if (!knownAwards.has(category)) continue
        if (category === 'nineToFive' && weekId < awardPools[0].firstWeek) continue
        if (category === 'doorzetter' && weekId < FIRST_WORDS_AND_DOORZETTER_WEEK_ID) continue
        const id = category as WrappedAwardId
        let counts = totals.get(login)
        if (!counts) { counts = new Map(); totals.set(login, counts) }
        counts.set(id, (counts.get(id) ?? 0) + 1)
      }
    }
  }
  return totals
}
