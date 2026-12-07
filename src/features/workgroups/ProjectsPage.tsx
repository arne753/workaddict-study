import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { Spinner } from '../../components/bits'
import { Modal } from '../../components/Modal'
import { newId } from '../../domain/ids'
import { validProjectName } from '../../domain/projectAdmin'
import { nextProjectColor } from '../../domain/projectColor'
import {
  assignProjects,
  defaultAssignments,
  type ProjectAccess,
} from '../../domain/study'
import type { Project, StudyGroup, Workspace } from '../../domain/types'
import { useI18n } from '../../i18n'
import { StorageError } from '../../storage'
import { BulkCreateProjects, BulkEditProjects, type SaveProjectPlan } from './BulkProjectDialogs'
import { DeleteProjectsDialog } from './DeleteProjectsDialog'
import { GroupChoices } from './GroupChoices'
import { ProjectAdminTable, type BatchKind, type BatchSelection } from './ProjectAdminTable'
import { useStudyManagement } from './useStudyManagement'
import './management.css'

type Editor = { kind: 'edit'; project?: Project } | { kind: 'create' } | { kind: 'batch'; action: BatchKind; selection: BatchSelection }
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
  const { access, canManage, workspace, save, busy } = useStudyManagement({ optimistic: false })
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [editor, setEditor] = useState<Editor | null>(null)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const close = useCallback(() => { setEditor(null); setUnconfirmed(false) }, [])
  const finish = useCallback(() => { setPicked(new Set()); close() }, [close])
  if (workspace.isPending) return <Spinner label={t('common.loading')} />
  if (!workspace.data) return <p role="alert">{t('study.loadWorkspaceError')}</p>

  const ws = workspace.data
  const study = ws.study ?? defaultAssignments(ws)
  const canDelete = canManage && access.can('deleteProjects')
  const savePlan: SaveProjectPlan = async (preview, build, summary) => {
    setUnconfirmed(false)
    const saved = await save((current) => {
      const refreshed = build(current)
      if (!refreshed.valid || refreshed.key !== preview.key) throw new StorageError('conflict')
      return refreshed.workspace
    }, summary, true)
    if (saved) finish()
    else setUnconfirmed(true)
    return saved
  }
  return (
    <>
      <div className="page-head bulk-project-head">
        <div>
          <h1>{t('nav.projects')}</h1>
          <p className="muted small study-page-subtitle">{t(canManage ? 'study.projectsSubtitle' : 'study.assignedProjectsSubtitle')}</p>
        </div>
        {canManage && <div className="row wrap">
          <button type="button" className="btn btn-primary" onClick={() => setEditor({ kind: 'edit' })}>{t('workGroups.newProject')}</button>
          <button type="button" className="btn" onClick={() => setEditor({ kind: 'create' })}>{t('projectAdmin.createTitle')}</button>
        </div>}
      </div>
      <ProjectAdminTable workspace={ws} login={access.login} manage={canManage} canDelete={canDelete} picked={picked} setPicked={setPicked}
        onEdit={(project) => setEditor({ kind: 'edit', project })} onBatch={(action, selection) => setEditor({ kind: 'batch', action, selection })} />
      {canManage && editor?.kind === 'edit' && (
        <ProjectForm project={editor.project} defaultColor={nextProjectColor(ws)} projects={ws.projects} groups={study.groups}
          onClose={close} busy={busy} onSave={async (fields, assignment) => {
            const id = editor.project?.id ?? newId()
            const change = (current: Workspace) => {
              const existing = current.projects.find((project) => project.id === id)
              if (editor.project && !existing) throw new StorageError('conflict')
              if (current.projects.some((project) => project.id !== id && project.name.trim().toLowerCase() === fields.name.toLowerCase()))
                throw new StorageError('conflict')
              const project: Project = { ...existing, id, ...fields }
              return {
                ...current,
                projects: existing ? current.projects.map((item) => item.id === id ? project : item) : [...current.projects, project],
                ...(assignment ? { study: assignAccess(current, [id], assignment) } : {}),
              }
            }
            if (await save(change, editor.project ? 'update study project' : 'create study project')) close()
          }} />
      )}
      {canManage && editor?.kind === 'create' && <BulkCreateProjects workspace={ws} groups={study.groups} busy={busy} failed={unconfirmed} onClose={close} save={savePlan} />}
      {canManage && editor?.kind === 'batch' && (editor.action === 'delete'
        ? canDelete && <DeleteProjectsDialog workspace={ws} selection={editor.selection} onClose={close} onDeleted={finish} />
        : <BulkEditProjects kind={editor.action} selection={editor.selection} workspace={ws} groups={study.groups} busy={busy} failed={unconfirmed} onClose={close} save={savePlan} />)}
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
  const disabled = !validProjectName(name) || duplicate || !choice.valid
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
