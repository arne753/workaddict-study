import { scoreDoorzetter } from '../src/domain/doorzetter.ts'

const minute = 60_000
const week = { start: 0, end: 7 * 24 * 60 * minute }
const rounds = 100

for (const [members, sessionsPerMember] of [[10, 28], [15, 28], [60, 100]]) {
  const sessions = Array.from({ length: members * sessionsPerMember }, (_, index) => {
    const member = index % members
    const ordinal = Math.floor(index / members)
    const minuteOfWeek = (ordinal % 7) * 1440 + 420 + (ordinal * 71 + member * 37) % 720
    const start = minuteOfWeek * minute
    return { login: `student-${member}`, start, end: start + (25 + index % 90) * minute, projectId: null, running: false }
  })
  for (let round = 0; round < 25; round++) scoreDoorzetter(sessions, week)
  const times = Array.from({ length: rounds }, () => {
    const then = performance.now()
    scoreDoorzetter(sessions, week)
    return performance.now() - then
  }).sort((first, second) => first - second)
  console.log(JSON.stringify({ members, sessions: sessions.length, rounds,
    medianMs: Number(times[rounds / 2].toFixed(3)), p95Ms: Number(times[Math.ceil(rounds * 0.95) - 1].toFixed(3)) }))
}
