import { useCallback, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Icon } from '../../components/Icon'
import { Modal, useConfirm } from '../../components/Modal'
import { ProjectPicker } from '../../components/Pickers'
import { Popover } from '../../components/Popover'
import type { Exam, ExamChange, ExamDay, ExamSchedule } from '../../domain/exams'
import { newId } from '../../domain/ids'
import { availableProjects } from '../../domain/study'
import type { Workspace } from '../../domain/types'
import { format } from '../../domain/zoned'
import { useI18n } from '../../i18n'
import { isStorageError } from '../../storage'
import { useSessionData } from '../auth/AuthContext'
import './exams.css'

export function NextExam({ day, today }: { day?: ExamDay; today: string }) {
  const { t, locale } = useI18n()
  if (!day?.subjects?.length) return null
  const date =
    day.date === today ? t('entries.today') : format(day.date, 'd MMM', { locale }, 'UTC')
  const count = day.subjects.length - 1
  const title = day.subjects[0] ?? t('exams.unavailable')
  return (
    <div className="next-exam small muted">
      <span className="next-exam-subject" title={title}>
        {title}
      </span>
      <time dateTime={day.date}>· {date}</time>
      {count > 0 && (
        <Popover
          buttonClassName="exam-more"
          hasPopup="dialog"
          restoreFocus
          label={t('exams.more', { count, date })}
          button={`+${count}`}
        >
          {() => (
            <div role="dialog" aria-label={date} className="exam-others">
              {day.subjects.slice(1).map((subject, i) => (
                <div key={i}>{subject ?? t('exams.unavailable')}</div>
              ))}
            </div>
          )}
        </Popover>
      )}
    </div>
  )
}

type Props = { schedule: ExamSchedule; today: string; workspace: Workspace }

export function MyExams(props: Props) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return (
    <>
      <button className="btn my-exams" type="button" onClick={() => setOpen(true)}>
        <Icon name="calendar" size={16} />
        {t('exams.title')}
      </button>
      {open && <ExamDialog {...props} close={close} />}
    </>
  )
}

const mine = ['my-exams'] as const
type Request = { change: ExamChange; operation: string }

function ExamDialog({ schedule, today, workspace, close }: Props & { close: () => void }) {
  const { t, locale } = useI18n()
  const { user } = useSessionData()
  const confirm = useConfirm()
  const client = useQueryClient()
  const list = useQuery({
    queryKey: mine,
    queryFn: () => schedule.list(),
    networkMode: 'always',
    retry: false,
    staleTime: 0,
  })
  const [editing, setEditing] = useState<Exam | null>(null)
  const [projectId, setProject] = useState<string | null>(null)
  const [date, setDate] = useState('')
  const form = useRef<HTMLFormElement>(null)
  const projects = availableProjects(workspace, [user.login])
  const selected = workspace.projects.find((p) => p.id === projectId)
  const eligible = projects.some((p) => p.id === projectId)
  const exams = list.data ?? []
  const upcoming = exams.filter((exam) => exam.date >= today)
  const past = exams.filter((exam) => exam.date < today).reverse()
  const duplicate = exams.some(
    (e) => e.id !== editing?.id && e.projectId === projectId && e.date === date,
  )
  const mutation = useMutation({
    mutationFn: ({ change, operation }: Request) => schedule.change(change, operation),
    retry: false,
    networkMode: 'always',
    onSuccess: async (result, { change }) => {
      await client.cancelQueries({ queryKey: mine })
      client.setQueryData<Exam[]>(mine, (current = []) => {
        const updated = current.filter((e) => e.id !== change.before?.id && e.id !== result?.id)
        if (result) updated.push(result)
        return updated.sort(
          (a, b) => a.date.localeCompare(b.date) || a.projectId.localeCompare(b.projectId),
        )
      })
      if (result || editing?.id === change.before?.id) edit(null)
      void client.invalidateQueries({ queryKey: ['next-exams'] })
      void client.invalidateQueries({ queryKey: mine })
    },
    onError: (error) => {
      if (isStorageError(error, 'conflict') || isStorageError(error, 'examDuplicate'))
        void client.invalidateQueries({ queryKey: mine })
    },
  })
  const busy = mutation.isPending
  const issue = mutation.error
  function edit(exam: Exam | null) {
    mutation.reset()
    setEditing(exam)
    setProject(exam?.projectId ?? null)
    setDate(exam?.date ?? '')
    if (exam) form.current?.querySelector('button')?.focus()
  }

  function item(exam: Exam) {
    const project = workspace.projects.find((p) => p.id === exam.projectId)
    const subject = project?.name ?? t('exams.unavailable')
    const label = format(exam.date, 'd MMM yyyy', { locale }, 'UTC')
    const args = { subject, date: label }
    return (
      <li key={exam.id} className="exam-item">
        <div>
          <div>
            {subject}
            {project?.archived && ` (${t('common.archived')})`}
          </div>
          <time className="small muted" dateTime={exam.date}>
            {label}
          </time>
        </div>
        <button
          type="button"
          className="btn btn-icon"
          aria-label={t('exams.edit', args)}
          disabled={busy}
          onClick={() => edit(exam)}
        >
          <Icon name="edit" size={16} />
        </button>
        <button
          type="button"
          className="btn btn-icon"
          aria-label={t('exams.remove', args)}
          disabled={busy}
          onClick={async () => {
            if (await confirm({ message: t('exams.confirm', args) })) {
              mutation.mutate({ change: { before: exam, after: null }, operation: newId() })
            }
          }}
        >
          <Icon name="trash" size={16} />
        </button>
      </li>
    )
  }
  return (
    <Modal title={t('exams.title')} onClose={close} dismissible={!busy}>
      <form
        className="exam-form"
        ref={form}
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy && projectId && eligible && date && !duplicate) {
            mutation.mutate({
              change: { before: editing, after: { projectId, date } },
              operation: newId(),
            })
          }
        }}
      >
        <div className="exam-fields">
          <div className="field">
            <span>{t('exams.subject')}</span>
            <ProjectPicker
              projects={projects}
              selectedProject={selected}
              requiredLabel={t('exams.subject')}
              disabled={busy}
              value={projectId}
              onChange={(id) => {
                setProject(id)
                mutation.reset()
              }}
            />
          </div>
          <label className="field">
            <span>{t('exams.date')}</span>
            <input
              className="input"
              type="date"
              required
              min="0001-01-01"
              max="9999-12-31"
              disabled={busy}
              value={date}
              onChange={(event) => {
                setDate(event.target.value)
                mutation.reset()
              }}
            />
          </label>
        </div>
        {projectId && !eligible && <p className="small muted">{t('exams.replace')}</p>}
        {(duplicate || issue) && (
          <div role="alert" className="exam-error small">
            {duplicate || isStorageError(issue, 'examDuplicate') ? (
              t('errors.examDuplicate')
            ) : isStorageError(issue, 'conflict') ? (
              t('exams.conflict')
            ) : isStorageError(issue, 'projectNotAssigned') ? (
              t('exams.replace')
            ) : (
              <>
                {t('exams.saveError')}{' '}
                <button
                  type="button"
                  className="btn"
                  onClick={() => mutation.mutate(mutation.variables!)}
                >
                  {t('common.retry')}
                </button>
              </>
            )}
          </div>
        )}
        <div className="modal-actions">
          {editing && (
            <button className="btn" type="button" disabled={busy} onClick={() => edit(null)}>
              {t('common.cancel')}
            </button>
          )}
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || !eligible || !date || duplicate || !list.data}
          >
            {t('common.save')}
          </button>
        </div>
      </form>
      {list.isPending && <p role="status">{t('common.loading')}</p>}
      {list.isError && (
        <div role="alert">
          {t('exams.loadError')}{' '}
          <button className="btn" onClick={() => void list.refetch()}>
            {t('common.retry')}
          </button>
        </div>
      )}
      {list.data && (
        <div>
          <h3 className="label">{t('exams.upcoming')}</h3>
          {upcoming.length ? (
            <ul className="exam-list">{upcoming.map(item)}</ul>
          ) : (
            <p className="small muted">{t('exams.empty')}</p>
          )}
        </div>
      )}
      {past.length > 0 && (
        <details className="exam-past">
          <summary className="label">{t('exams.past', { count: past.length })}</summary>
          <ul className="exam-list">{past.map(item)}</ul>
        </details>
      )}
      <div className="modal-actions">
        <button className="btn" type="button" disabled={busy} onClick={close}>
          {t('common.close')}
        </button>
      </div>
    </Modal>
  )
}
