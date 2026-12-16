import type { WrappedAward } from './weeklyWrapped'
import { WRAPPED_AWARDS, type WrappedAwardId } from './wrappedAwardIds'

export type WrappedAwardLedger = Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>
export type LifetimeTrophyCounts = ReadonlyMap<WrappedAwardId, number>
const knownAwards = new Set<string>(WRAPPED_AWARDS)

export function addWrappedAwards(ledger: WrappedAwardLedger, weekId: string, awards: readonly WrappedAward[]): WrappedAwardLedger {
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

export function lifetimeTrophyCounts(ledger: WrappedAwardLedger, latest: string) {
  const totals = new Map<string, Map<WrappedAwardId, number>>()
  for (const [weekId, week] of Object.entries(ledger)) {
    if (weekId > latest) continue
    for (const [member, awards] of Object.entries(week)) {
      const login = member.toLowerCase()
      for (const category of new Set(awards)) {
        if (!knownAwards.has(category)) continue
        const id = category as WrappedAwardId
        let counts = totals.get(login)
        if (!counts) { counts = new Map(); totals.set(login, counts) }
        counts.set(id, (counts.get(id) ?? 0) + 1)
      }
    }
  }
  return totals
}
