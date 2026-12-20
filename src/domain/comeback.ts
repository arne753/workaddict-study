import type { WrappedAwardLedger } from './lifetimeTrophies'
import type { StudyWindow } from './studyAnalytics'

export const FIRST_COMEBACK_MEMBERSHIP_WEEK = '2026-W51'
export type MembershipHistory = ReadonlyMap<string, readonly StudyWindow[]>
export type ComebackConfirmations = Readonly<Record<string, Readonly<Record<string, StudyWindow>>>>

export function eligibleForComeback(history: MembershipHistory | undefined, login: string, week: StudyWindow) {
  let latest = -Infinity
  for (const { start, end } of history?.get(login) ?? []) {
    if (start < week.end && end > week.start) latest = Math.max(latest, start)
  }
  return latest > -Infinity && latest < week.start
}

export function confirmedComebacks(ledger: WrappedAwardLedger, confirmations: ComebackConfirmations,
  history: MembershipHistory): WrappedAwardLedger {
  let confirmed = ledger
  for (const [weekId, week] of Object.entries(ledger)) {
    if (weekId < FIRST_COMEBACK_MEMBERSHIP_WEEK) continue
    let updated = week
    for (const [login, awards] of Object.entries(week)) {
      if (awards.includes('comeback')) updated = { ...updated, [login]: awards.filter((id) => id !== 'comeback') }
    }
    if (updated !== week) confirmed = { ...confirmed, [weekId]: updated }
  }
  for (const [weekId, winners] of Object.entries(confirmations)) {
    if (weekId < FIRST_COMEBACK_MEMBERSHIP_WEEK) continue
    const week = { ...confirmed[weekId] }
    for (const [login, window] of Object.entries(winners)) {
      if (!eligibleForComeback(history, login, window)) continue
      const awards = Object.hasOwn(week, login) ? week[login] : undefined
      week[login] = [...(awards ?? []), 'comeback']
    }
    confirmed = { ...confirmed, [weekId]: week }
  }
  return confirmed
}
