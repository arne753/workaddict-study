import type { TimeEntry } from '../../src/domain/types'
import { startOfWeek, startOfDay, addWeeks } from '../../src/domain/zoned'
import { type Change, insert } from './records'

// Only the all-time record-breaker score needs more than two completed
// weeks. The historical ledger and versioned scoring remain untouched.
export function totals(entries: TimeEntry[], zone: string) {
  const sums = new Map<number, number>()
  let monday = Infinity,
    end = -Infinity
  for (const entry of entries) {
    const from = Date.parse(entry.start),
      to = Date.parse(entry.end)
    if (from < monday || from >= end) {
      monday = startOfWeek(from, zone).getTime()
      end = startOfDay(addWeeks(monday, 1, zone), zone).getTime()
    }
    if (to > from && to <= end) sums.set(monday, (sums.get(monday) ?? 0) + to - from)
  }
  return sums
}
export function weekChanges(
  path: string,
  before: TimeEntry[],
  after: TimeEntry[],
  zone: string,
  oldZone = zone,
) {
  const a = totals(before, oldZone),
    b = totals(after, zone)
  const result: Change[] = []
  for (const week of new Set([...a.keys(), ...b.keys()])) {
    if (a.get(week) === b.get(week)) continue
    if (!b.has(week))
      result.push({ sql: 'DELETE FROM weekly WHERE path=? AND week=?', args: [path, week] })
    else
      result.push(
        insert('weekly', { path, login: path.split('/')[1]!, week, ms: b.get(week)! }, true),
      )
  }
  return result
}
