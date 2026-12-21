import type { WrappedAwardLedger } from './lifetimeTrophies'
import type { StudyWindow } from './studyAnalytics'
import { completedStudyWeek, wrappedWeekFromId } from './wrappedWeek'

export const FIRST_COMEBACK_MEMBERSHIP_WEEK = '2026-W51'
export const FIRST_FULL_COMEBACK_MEMBERSHIP_WEEK = '2026-W52'
export type MembershipHistory = ReadonlyMap<string, readonly StudyWindow[]>
export type ComebackWindow = StudyWindow & { zone?: string }
export type ComebackConfirmations = Readonly<Record<string, Readonly<Record<string, ComebackWindow>>>>

export function eligibleForComeback(history: MembershipHistory | undefined, login: string, weekId: string, week: ComebackWindow) {
  const periods = history?.get(login) ?? []
  if (weekId < FIRST_FULL_COMEBACK_MEMBERSHIP_WEEK) {
    let latest = -Infinity
    for (const { start, end } of periods) {
      if (start < week.end && end > week.start) latest = Math.max(latest, start)
    }
    return latest > -Infinity && latest < week.start
  }
  if (!week.zone) return false
  const calendarWeek = wrappedWeekFromId(weekId, week.zone)
  if (calendarWeek?.start !== week.start || calendarWeek.end !== week.end) return false
  const comparison = completedStudyWeek(week.start, week.zone)
  let coveredUntil = comparison.start
  for (const { start, end } of periods) {
    if (end <= coveredUntil) continue
    if (start > coveredUntil) return false
    coveredUntil = end
    if (coveredUntil >= comparison.end) return true
  }
  return false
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
      if (!eligibleForComeback(history, login, weekId, window)) continue
      const awards = Object.hasOwn(week, login) ? week[login] : undefined
      week[login] = [...(awards ?? []), 'comeback']
    }
    confirmed = { ...confirmed, [weekId]: week }
  }
  return confirmed
}
