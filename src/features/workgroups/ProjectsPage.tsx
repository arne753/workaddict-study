import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Spinner } from '../../components/bits'
import { Modal } from '../../components/Modal'
import { newId } from '../../domain/ids'
import { nextProjectColor } from '../../domain/projectColor'
import {
  assignProjects,
  assignedProjectIds,
  defaultAssignments,
  type ProjectAccess,
} from '../../domain/study'
import type { Project, StudyGroup, Workspace } from '../../domain/types'
import { useI18n } from '../../i18n'
import { StorageError } from '../../storage'
import { GroupChoices, GroupLabels } from './GroupChoices'
import { useStudyManagement } from './useStudyManagement'
import './management.css'

type Editor = { kind: 'edit'; project?: Project } | { kind: 'bulk' }
type AccessMode = ProjectAccess['mode'] | 'keep' | ''

function assignAccess(workspace: Workspace, projectIds: string[], assignment: ProjectAccess) {
  const study = workspace.study ?? defaultAssignments(workspace)
  if (
    assignment.mode === 'groups' &&
    (!assignment.groupIds.length ||
      assignment.groupIds.some((id) => !study.groups.some((group) => group.id === id)))
  ) {
    throw new StorageError('conflict')
  }
  return assignProjects(study, projectIds, assignment)
}

export default function ProjectsPage() {
  const { t } = useI18n()
  const { access, canManage, workspace, save, busy } = useStudyManagement()
  const [picked, setPicked] = useState<string[]>([])
  const [showArchived, setShowArchived] = useState(false)
  const [search, setSearch] = useState('')
  const [editor, setEditor] = useState<Editor | null>(null)
  if (workspace.isPending) return <Spinner label={t('common.loading')} />
  if (!workspace.data) return <p role="alert">{t('study.loadWorkspaceError')}</p>

  const ws = workspace.data
  const study = ws.study ?? defaultAssignments(ws)
  const assigned = assignedProjectIds(ws, access.login)
  const available = ws.projects.filter(({ id }) => canManage || assigned.has(id))
  const visible = available
    .filter(
      (project) =>
        (showArchived || !project.archived) &&
        project.name.toLowerCase().includes(search.trim().toLowerCase()),
    )
    .sort((a, b) => a.name.localeCompare(b.name))
  const selected = visible.filter((project) => picked.includes(project.id)).map(({ id }) => id)
  const toggle = (id: string, value: boolean) =>
    setPicked(value ? [...picked, id] : picked.filter((item) => item !== id))
  const close = () => setEditor(null)

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('nav.projects')}</h1>
          <p className="muted small study-page-subtitle">
            {t(canManage ? 'study.projectsSubtitle' : 'study.assignedProjectsSubtitle')}
          </p>
        </div>
        {canManage && (
          <button className="btn btn-primary" onClick={() => setEditor({ kind: 'edit' })}>
            {t('workGroups.newProject')}
          </button>
        )}
      </div>
      <section
        className="card study-management"
        aria-labelledby="study-projects"
        data-tour="work-groups"
      >
        <div className="study-management-head">
          <h2 id="study-projects">
            {t(canManage ? 'study.academicSubjects' : 'study.yourSubjects')}
          </h2>
          <div className="row wrap study-project-tools">
            <input
              type="search"
              className="input"
              aria-label={t('study.searchProjects')}
              placeholder={t('study.searchProjects')}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value)
                setPicked([])
              }}
            />
            <label className="checkbox small">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(event) => {
                  setShowArchived(event.target.checked)
                  setPicked([])
                }}
              />
              {t('workGroups.showArchived')}
            </label>
            {canManage && (
              <button
                className="btn"
                disabled={selected.length === 0 || busy}
                onClick={() => setEditor({ kind: 'bulk' })}
              >
                {t('study.assignSelected', { count: selected.length })}
              </button>
            )}
          </div>
        </div>
        <div
          className="study-table-scroll"
          tabIndex={0}
          role="region"
          aria-labelledby="study-projects"
        >
          <table className="study-management-table projects-table">
            <thead>
              <tr>
                {canManage && (
                  <th className="study-select-cell" scope="col">
                    <input
                      type="checkbox"
                      aria-label={t('study.selectAllProjects')}
                      checked={Boolean(visible.length) && selected.length === visible.length}
                      onChange={(event) =>
                        setPicked(event.target.checked ? visible.map(({ id }) => id) : [])
                      }
                    />
                  </th>
                )}
                <th scope="col">{t('study.projectName')}</th>
                <th scope="col">{t('study.groups')}</th>
                <th scope="col">{t('study.projectAccess')}</th>
                <th scope="col">{t('study.timerStatus')}</th>
                {canManage && <th scope="col">{t('study.actions')}</th>}
              </tr>
            </thead>
            <tbody>
              {visible.map((project) => {
                const groups = study.groups.filter((group) => group.projectIds.includes(project.id))
                const shared = study.sharedProjectIds.includes(project.id)
                const direct = study.direct.some((item) => item.projectIds.includes(project.id))
                const audience = shared
                  ? 'sharedStatus'
                  : direct
                    ? 'individualAccess'
                    : groups.length
                      ? 'groupStatus'
                      : 'noProjectAccess'
                return (
                  <tr key={project.id}>
                    {canManage && (
                      <td className="study-select-cell">
                        <input
                          type="checkbox"
                          aria-label={t('study.selectNamed', { name: project.name })}
                          checked={selected.includes(project.id)}
                          onChange={(event) => toggle(project.id, event.target.checked)}
                        />
                      </td>
                    )}
                    <th scope="row">
                      <span className="row study-project-name">
                        <span
                          aria-hidden="true"
                          className="study-project-color"
                          style={{ backgroundColor: project.color }}
                        />
                        <strong>{project.name}</strong>
                      </span>
                    </th>
                    <td>
                      <GroupLabels groups={groups} />
                    </td>
                    <td>
                      <span className="chip" data-shared={shared || undefined}>
                        {t(`study.${audience}`)}
                      </span>
                    </td>
                    <td className="small muted">
                      {t(project.archived ? 'common.archived' : 'study.projectActive')}
                    </td>
                    {canManage && (
                      <td>
                        <button
                          className="btn btn-sm"
                          type="button"
                          aria-label={t('study.editProject', { name: project.name })}
                          onClick={() => setEditor({ kind: 'edit', project })}
                        >
                          {t('study.edit')}
                        </button>
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {visible.length === 0 && (
          <p className="study-management-note small muted">{t('study.noProjectsShown')}</p>
        )}
        {canManage && (
          <p className="study-management-note small muted">{t('study.projectTableHint')}</p>
        )}
      </section>
      {canManage && editor?.kind === 'edit' && (
        <ProjectForm
          project={editor.project}
          defaultColor={nextProjectColor(ws)}
          projects={ws.projects}
          groups={study.groups}
          onClose={close}
          busy={busy}
          onSave={async (fields, assignment) => {
            const id = editor.project?.id ?? newId()
            const change = (current: Workspace) => {
              const existing = current.projects.find((project) => project.id === id)
              if (editor.project && !existing) throw new StorageError('conflict')
              if (
                current.projects.some(
                  (project) =>
                    project.id !== id &&
                    project.name.trim().toLowerCase() === fields.name.toLowerCase(),
                )
              )
                throw new StorageError('conflict')
              const project: Project = { ...existing, id, ...fields }
              return {
                ...current,
                projects: existing
                  ? current.projects.map((item) => (item.id === id ? project : item))
                  : [...current.projects, project],
                ...(assignment ? { study: assignAccess(current, [id], assignment) } : {}),
              }
            }
            if (
              await save(change, editor.project ? 'update study project' : 'create study project')
            )
              close()
          }}
        />
      )}
      {canManage && editor?.kind === 'bulk' && (
        <BulkProjectForm
          count={selected.length}
          groups={study.groups}
          onClose={close}
          busy={busy}
          onSave={async (assignment) => {
            if (
              selected.length &&
              (await save((current) => {
                if (selected.some((id) => !current.projects.some((project) => project.id === id)))
                  throw new StorageError('conflict')
                return { ...current, study: assignAccess(current, selected, assignment) }
              }, 'assign study project access'))
            ) {
              setPicked([])
              close()
            }
          }}
        />
      )}
    </>
  )
}

function useAccessChoice(keep: boolean, initialGroups: string[] = []) {
  const [mode, setMode] = useState<AccessMode>(keep ? 'keep' : '')
  const [ids, setIds] = useState(initialGroups)
  const valid = mode === 'shared' || mode === 'keep' || (mode === 'groups' && ids.length > 0)
  const assignment: ProjectAccess | null =
    mode === 'shared' ? { mode } : mode === 'groups' ? { mode, groupIds: ids } : null
  return { mode, setMode, ids, setIds, valid, assignment, keep }
}

function AccessChoice({
  choice,
  groups,
}: {
  choice: ReturnType<typeof useAccessChoice>
  groups: StudyGroup[]
}) {
  const { t } = useI18n()
  const options = [...(choice.keep ? (['keep'] as const) : []), 'shared', 'groups'] as const
  return (
    <fieldset className="study-choices">
      <legend>{t('study.projectAccess')}</legend>
      {options.map((mode) => (
        <label className="checkbox" key={mode}>
          <input
            type="radio"
            name="project-access"
            checked={choice.mode === mode}
            onChange={() => choice.setMode(mode)}
          />
          {t(`study.access_${mode}`)}
        </label>
      ))}
      {choice.mode === 'groups' && (
        <GroupChoices groups={groups} value={choice.ids} onChange={choice.setIds} />
      )}
      {choice.mode === 'groups' && !groups.length && <Link to="/people">{t('nav.people')}</Link>}
    </fieldset>
  )
}

type FormProps = { groups: StudyGroup[]; busy: boolean; onClose: () => void }
type ProjectFields = Pick<Project, 'name' | 'color' | 'archived'>

function ProjectForm({
  project,
  defaultColor,
  projects,
  groups,
  onClose,
  busy,
  onSave,
}: FormProps & {
  project?: Project
  defaultColor: string
  projects: Project[]
  onSave: (fields: ProjectFields, assignment: ProjectAccess | null) => Promise<void>
}) {
  const { t } = useI18n()
  const [name, setName] = useState(project?.name ?? '')
  const [color, setColor] = useState(project?.color ?? defaultColor)
  const [archived, setArchived] = useState(project?.archived ?? false)
  const choice = useAccessChoice(
    Boolean(project),
    groups.filter((group) => project && group.projectIds.includes(project.id)).map(({ id }) => id),
  )
  const duplicate = projects.some(
    (item) =>
      item.id !== project?.id && item.name.trim().toLowerCase() === name.trim().toLowerCase(),
  )
  const disabled = !name.trim() || duplicate || !choice.valid
  return (
    <Modal
      title={project ? t('study.editProject', { name: project.name }) : t('workGroups.newProject')}
      onClose={onClose}
    >
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy && !disabled)
            void onSave({ name: name.trim(), color, archived }, choice.assignment)
        }}
      >
        <label className="field">
          <span>{t('study.projectName')}</span>
          <input
            className="input"
            required
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {duplicate && <p className="form-error">{t('study.duplicateName')}</p>}
        <label className="row">
          <input type="color" value={color} onChange={(event) => setColor(event.target.value)} />
          {t('study.projectColor')}
        </label>
        <AccessChoice choice={choice} groups={groups} />
        {project && choice.assignment && (
          <p className="small muted">{t('study.replaceProjectAccessHint')}</p>
        )}
        {project && (
          <label className="checkbox">
            <input
              type="checkbox"
              checked={archived}
              onChange={(event) => setArchived(event.target.checked)}
            />
            {t('study.archiveProject')}
          </label>
        )}
        <ProjectActions
          busy={busy}
          disabled={disabled}
          onClose={onClose}
          label={t('common.save')}
        />
      </form>
    </Modal>
  )
}

function BulkProjectForm({
  count,
  groups,
  onClose,
  busy,
  onSave,
}: FormProps & { count: number; onSave: (assignment: ProjectAccess) => Promise<void> }) {
  const { t } = useI18n()
  const choice = useAccessChoice(false)
  return (
    <Modal title={t('study.assignSelected', { count })} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy && choice.valid && choice.assignment) void onSave(choice.assignment)
        }}
      >
        <p className="small muted">{t('study.replaceProjectAccessHint')}</p>
        <AccessChoice choice={choice} groups={groups} />
        <ProjectActions
          busy={busy}
          disabled={!choice.valid}
          onClose={onClose}
          label={t('study.saveAssignments')}
        />
      </form>
    </Modal>
  )
}

function ProjectActions({
  busy,
  disabled,
  onClose,
  label,
}: {
  busy: boolean
  disabled: boolean
  onClose: () => void
  label: string
}) {
  const { t } = useI18n()
  return (
    <div className="modal-actions">
      <button type="button" className="btn" disabled={busy} onClick={onClose}>
        {t('common.cancel')}
      </button>
      <button className="btn btn-primary" disabled={busy || disabled}>
        {label}
      </button>
    </div>
  )
}
