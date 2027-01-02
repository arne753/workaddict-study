import type { Exam, ExamSummary } from '../../src/domain/exams'
import { isValidZone } from '../../src/domain/zoneNames'
import { dateKey } from '../../src/domain/zoned'
import type { DB } from './records'

export async function schedule(db: DB, account: string) {
  const { results } = await db
    .prepare(
      'SELECT id,project AS projectId,day AS date FROM exams WHERE account=? ORDER BY day,project',
    )
    .bind(account)
    .all<Exam>()
  return results
}

// Project names are shared just as they are for study activity. No record IDs,
// historical or subsequent days, or assignment details leave this projection.
export async function nextExams(db: DB, zone: string): Promise<ExamSummary> {
  const today = dateKey(Date.now(), isValidZone(zone) ? zone : 'UTC')
  const { results } = await db
    .prepare(
      `SELECT p.login,e.day,j.name FROM people p
       JOIN exams e ON e.account=p.account AND e.day=(
         SELECT MIN(day) FROM exams WHERE account=p.account AND day>=?
       )
       LEFT JOIN projects j ON j.id=e.project
       WHERE p.enabled=1 ORDER BY p.login,e.project`,
    )
    .bind(today)
    .all<{ login: string; day: string; name: string | null }>()
  const members: ExamSummary['members'] = Object.create(null)
  for (const { login, day, name } of results) {
    const next = (members[login] ??= { date: day, subjects: [] })
    next.subjects.push(name)
  }
  return { today, members }
}
