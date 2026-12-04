import { useState } from 'react'
import { FilterPicker } from '../../components/Pickers'
import { useConfirm } from '../../components/Modal'
import { useToast } from '../../components/Toasts'
import { newId } from '../../domain/ids'
import { defaultAssignments } from '../../domain/study'
import type { StudyAssignments, StudyGroup, Workspace } from '../../domain/types'
import { useI18n } from '../../i18n'
import { StorageError } from '../../storage'
import { useMembers, useUpdateWorkspace } from '../data/hooks'
import { useErrorToast } from '../data/useErrorText'

type Option = { id: string; label: string; color?: string }
type Save = (
  change: (study: StudyAssignments) => StudyAssignments,
  summary: string,
) => Promise<boolean>

function AssignmentPicker({
  label,
  options,
  selected,
  onChange,
}: {
  label: string
  options: Option[]
  selected: string[]
  onChange: (ids: string[]) => void
}) {
  const all = options.map(({ id }) => id)
  return (
    <FilterPicker
      label={label}
      options={options}
      value={all.length && all.every((id) => selected.includes(id)) ? null : selected}
      onChange={(ids) => onChange(ids ?? all)}
    />
  )
}

export function StudyGroups({
  workspace,
  canManage,
}: {
  workspace: Workspace
  canManage: boolean
}) {
  const { t } = useI18n()
  const toast = useToast()
  const onError = useErrorToast()
  const update = useUpdateWorkspace()
  const members = useMembers()
  const study = workspace.study ?? defaultAssignments(workspace)
  const [selected, setSelected] = useState('')
  const [member, setMember] = useState('')
  const group = study.groups.find((item) => item.id === selected)
  const memberOptions = [
    ...new Set([
      ...(members.data ?? []).map(({ login }) => login),
      ...study.groups.flatMap((item) => item.members),
      ...study.direct.map(({ login }) => login),
    ]),
  ]
    .sort()
    .map((login) => ({ id: login, label: login }))
  const projects = workspace.projects.map(({ id, name, color }) => ({ id, label: name, color }))
  const save: Save = async (change, summary) => {
    try {
      await update.mutateAsync({
        summary,
        fn: (current) => ({
          ...current,
          study: change(current.study ?? defaultAssignments(current)),
        }),
      })
      toast.info(t('study.saved'))
      return true
    } catch (error) {
      onError(error)
      return false
    }
  }

  return (
    <section className="card study-settings" aria-labelledby="study-groups-title">
      <h2 id="study-groups-title">{t('study.groups')}</h2>
      <p className="muted small">{t('study.assignmentHint')}</p>
      {!canManage ? (
        <p className="muted small">{t('workGroups.roleHint')}</p>
      ) : (
        <div className="study-settings-grid">
          <div className="stack">
            <label className="field">
              <span>{t('study.group')}</span>
              <select
                className="input"
                value={group?.id ?? ''}
                disabled={update.isPending}
                onChange={(event) => setSelected(event.target.value)}
              >
                <option value="">{t('study.newGroup')}</option>
                {study.groups.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <GroupEditor
              key={group?.id ?? 'new'}
              group={group}
              groups={study.groups}
              projects={projects}
              sharedProjectIds={study.sharedProjectIds}
              members={memberOptions}
              pending={update.isPending}
              save={save}
              select={setSelected}
            />
          </div>
          <div className="stack">
            <AssignmentEditor
              key={study.sharedProjectIds.join(',')}
              title={t('study.shared')}
              initial={study.sharedProjectIds}
              projects={projects}
              pending={update.isPending}
              onSave={(ids) =>
                save((current) => ({ ...current, sharedProjectIds: ids }), 'update shared projects')
              }
            />
            <label className="field">
              <span>{t('study.directMember')}</span>
              <select
                className="input"
                value={member}
                disabled={update.isPending}
                onChange={(event) => setMember(event.target.value)}
              >
                <option value="">{t('study.chooseMember')}</option>
                {memberOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            {member && (
              <AssignmentEditor
                key={member}
                title={t('study.directProjects')}
                initial={study.direct.find((item) => item.login === member)?.projectIds ?? []}
                projects={projects}
                pending={update.isPending}
                onSave={(ids) =>
                  save(
                    (current) => ({
                      ...current,
                      direct: [
                        ...current.direct.filter((item) => item.login !== member),
                        ...(ids.length ? [{ login: member, projectIds: ids }] : []),
                      ],
                    }),
                    'update direct project assignments',
                  )
                }
              />
            )}
          </div>
        </div>
      )}
    </section>
  )
}

function GroupEditor({
  group,
  groups,
  projects,
  sharedProjectIds,
  members,
  pending,
  save,
  select,
}: {
  group?: StudyGroup
  groups: StudyGroup[]
  projects: Option[]
  sharedProjectIds: string[]
  members: Option[]
  pending: boolean
  save: Save
  select: (id: string) => void
}) {
  const { t } = useI18n()
  const confirm = useConfirm()
  const [name, setName] = useState(group?.name ?? '')
  const [logins, setLogins] = useState(group?.members ?? [])
  const [projectIds, setProjectIds] = useState(group?.projectIds ?? [])
  const [unshare, setUnshare] = useState(false)
  const sharedCount = projectIds.filter((id) => sharedProjectIds.includes(id)).length
  const duplicate = groups.some(
    (item) => item.id !== group?.id && item.name.toLowerCase() === name.trim().toLowerCase(),
  )
  return (
    <form
      className="stack"
      onSubmit={async (event) => {
        event.preventDefault()
        if (!name.trim() || duplicate) return
        const next = { id: group?.id ?? newId(), name: name.trim(), members: logins, projectIds }
        const saved = await save(
          (study) => {
            if (group && !study.groups.some((item) => item.id === group.id)) {
              throw new StorageError('conflict')
            }
            return {
              ...study,
              groups: group
                ? study.groups.map((item) => (item.id === group.id ? next : item))
                : [...study.groups, next],
              sharedProjectIds: unshare
                ? study.sharedProjectIds.filter((id) => !next.projectIds.includes(id))
                : study.sharedProjectIds,
            }
          },
          group ? 'update study group' : 'add study group',
        )
        if (saved) {
          setUnshare(false)
          select(next.id)
        }
      }}
    >
      <label className="field">
        <span>{t('study.groupName')}</span>
        <input
          className="input"
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
          maxLength={100}
        />
      </label>
      {duplicate && (
        <p className="small muted" role="alert">
          {t('workGroups.nameTaken')}
        </p>
      )}
      <div className="row wrap">
        <AssignmentPicker
          label={t('stats.members')}
          options={members}
          selected={logins}
          onChange={setLogins}
        />
        <AssignmentPicker
          label={t('stats.projects')}
          options={projects}
          selected={projectIds}
          onChange={setProjectIds}
        />
      </div>
      {sharedCount > 0 && (
        <div className="stack">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={unshare}
              disabled={pending}
              onChange={(event) => setUnshare(event.target.checked)}
            />
            <span>{t('study.unshare', { count: sharedCount })}</span>
          </label>
          <p className="muted small">{t('study.unshareHint')}</p>
        </div>
      )}
      <div className="row wrap">
        <button className="btn btn-primary" disabled={pending || !name.trim() || duplicate}>
          {t('study.saveGroup')}
        </button>
        {group && (
          <button
            className="btn"
            type="button"
            disabled={pending}
            onClick={async () => {
              if (
                !(await confirm({
                  message: t('study.deleteGroupConfirm', { name: group.name }),
                  danger: true,
                }))
              )
                return
              const saved = await save(
                (study) => ({
                  ...study,
                  groups: study.groups.filter((item) => item.id !== group.id),
                }),
                'delete study group',
              )
              if (saved) select('')
            }}
          >
            {t('study.deleteGroup')}
          </button>
        )}
      </div>
    </form>
  )
}

function AssignmentEditor({
  title,
  initial,
  projects,
  pending,
  onSave,
}: {
  title: string
  initial: string[]
  projects: Option[]
  pending: boolean
  onSave: (ids: string[]) => Promise<boolean>
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<string[]>()
  return (
    <form
      className="row wrap study-assignment-editor"
      onSubmit={async (event) => {
        event.preventDefault()
        if (draft && (await onSave(draft))) setDraft(undefined)
      }}
    >
      <AssignmentPicker
        label={title}
        options={projects}
        selected={draft ?? initial}
        onChange={setDraft}
      />
      <button className="btn" disabled={pending || !draft}>
        {t('study.saveAssignments')}
      </button>
    </form>
  )
}
