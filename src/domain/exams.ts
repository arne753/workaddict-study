export type ExamFields = { projectId: string; date: string }
export type Exam = ExamFields & { id: string }
export type ExamChange = { before: Exam | null; after: ExamFields | null }
export type ExamDay = { date: string; subjects: (string | null)[] }
export type ExamSummary = { today: string; members: Record<string, ExamDay> }

export interface ExamSchedule {
  next(today: string): Promise<ExamSummary | null>
  list(): Promise<Exam[]>
  change(change: ExamChange, operation: string): Promise<Exam | null>
}

export function validExam(value: ExamFields, saved: boolean) {
  if (
    !value ||
    typeof value !== 'object' ||
    Object.keys(value).length !== (saved ? 3 : 2) ||
    (saved && typeof (value as Exam).id !== 'string') ||
    typeof value.projectId !== 'string' ||
    !value.projectId ||
    typeof value.date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value.date) ||
    value.date.startsWith('0000')
  )
    return false
  // Round-trip calendar fields without applying a browser or workspace offset.
  const instant = Date.parse(value.date + 'T00:00:00Z')
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === value.date
}
