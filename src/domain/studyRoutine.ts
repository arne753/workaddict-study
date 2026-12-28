import { HOUR_MS, type StudyDay, type StudySession, type StudyWindow } from './studyAnalytics'
import { offsetTransition, wallClock } from './zoned'

const halfHour = HOUR_MS / 2
const slots = 48

// A fall-back hour contributes both elapsed occurrences to the same wall-time bins.
// Boundaries use real instants, including on days with non-hour offset changes.
function bins(day: StudyDay, zone: string) {
  const ranges = []
  const transition = offsetTransition(day.start, day.end, zone)
  let start = day.start
  for (const limit of transition === null ? [day.end] : [transition, day.end]) {
    const clock = wallClock(start, zone)
    let local = clock.hours * HOUR_MS + clock.minutes * 60_000 + clock.seconds * 1000
    while (start < limit) {
      const index = Math.floor(local / halfHour)
      const end = Math.min(limit, start + (index + 1) * halfHour - local)
      ranges.push({ start, end, index })
      local += end - start
      start = end
    }
  }
  return ranges
}

function distribution(ranges: ReturnType<typeof bins>, intervals: StudyWindow[]) {
  const weights = Array<number>(slots).fill(0)
  let total = 0
  let i = 0
  for (const { start, end, index } of ranges) {
    while (i < intervals.length && intervals[i]!.end <= start) i++
    for (let j = i; j < intervals.length && intervals[j]!.start < end; j++) {
      const interval = intervals[j]!
      const duration = Math.min(end, interval.end) - Math.max(start, interval.start)
      weights[index] = weights[index]! + duration
      total += duration
    }
  }
  if (total < HOUR_MS) return null
  // Circular 1:2:1 smoothing treats adjacent times across midnight alike.
  return weights.map((weight, i) => (weights[(i + slots - 1) % slots]! + 2 * weight + weights[(i + 1) % slots]!) / (4 * total))
}

export function routineScores(sessions: readonly StudySession[], days: readonly StudyDay[], zone: string) {
  const scores = new Map<string, { score: number; count: number }>()
  if (days.length < 4) return scores
  const calendar = days.map(day => bins(day, zone))
  const members = new Map<string, StudyWindow[]>()
  for (const { login, start, end, running } of sessions) {
    if (running || !(end > start) || start < days[0]!.start || end > days[days.length - 1]!.end) continue
    const entries = members.get(login) ?? []
    entries.push({ start, end })
    members.set(login, entries)
  }
  for (const [login, entries] of members) {
    const merged: StudyWindow[] = []
    for (const interval of entries.sort((a, b) => a.start - b.start)) {
      const last = merged.at(-1)
      if (!last || interval.start > last.end) merged.push(interval)
      else if (interval.end > last.end) merged[merged.length - 1] = { start: last.start, end: interval.end }
    }
    const daily = calendar.map(day => distribution(day, merged)).filter(day => day !== null)
    if (daily.length < 4) continue
    let overlap = 0
    let pairs = 0
    for (let i = 0; i < daily.length; i++) {
      for (let j = 0; j < i; j++) {
        for (let k = 0; k < slots; k++) overlap += Math.min(daily[i]![k]!, daily[j]![k]!)
        pairs++
      }
    }
    scores.set(login, { score: Math.round(overlap * 10000 / pairs) / 100, count: daily.length })
  }
  return scores
}
