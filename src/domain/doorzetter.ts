import type { StudySession, StudyWindow } from './studyAnalytics'

export function scoreDoorzetter(sessions: readonly StudySession[], week: StudyWindow, eligible?: ReadonlySet<string>) {
  const members = new Set<string>()
  const events: { time: number; login: string; delta: 1 | -1 }[] = []
  for (const session of sessions) {
    const login = session.login.toLowerCase()
    const start = Math.max(week.start, session.start)
    const end = Math.min(week.end, session.end)
    if (session.running || !(start < end) || (eligible && !eligible.has(login))) continue
    members.add(login)
    events.push({ time: start, login, delta: 1 }, { time: end, login, delta: -1 })
  }
  const scores = new Map<string, { numerator: bigint; studyMs: number }>()
  const participants = members.size
  if (participants < 2) return { scores, denominator: 0 }

  events.sort((first, second) => first.time - second.time)
  const active = new Map<string, { sessions: number; start: number; weightedStart: bigint }>()
  let time = week.start
  let weightedTime = 0n
  for (const event of events) {
    if (event.time > time) {
      const scarcity = BigInt(participants - active.size)
      weightedTime += BigInt(event.time - time) * scarcity * scarcity
      time = event.time
    }
    // Each member claims the change in weighted time across their union of active sessions.
    // Events at the same timestamp add no elapsed time, regardless of their order.
    const current = active.get(event.login)
    if (event.delta === 1) {
      if (current) current.sessions++
      else active.set(event.login, { sessions: 1, start: time, weightedStart: weightedTime })
    } else if (current && --current.sessions === 0) {
      const previous = scores.get(event.login)
      scores.set(event.login, {
        numerator: (previous?.numerator ?? 0n) + weightedTime - current.weightedStart,
        studyMs: (previous?.studyMs ?? 0) + time - current.start,
      })
      active.delete(event.login)
    }
  }
  return { scores, denominator: 60_000 * (participants - 1) ** 2 }
}
