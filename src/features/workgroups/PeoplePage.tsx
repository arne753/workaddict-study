import { useState } from 'react'
import { Avatar, Spinner } from '../../components/bits'
import { Modal, useConfirm } from '../../components/Modal'
import { memberName } from '../../domain/displayName'
import { useToast } from '../../components/Toasts'
import { newId } from '../../domain/ids'
import { STUDY_ROLES } from '../../domain/permissions'
import { assignMembers, defaultAssignments, setMemberGroups } from '../../domain/study'
import type { Role, StudyAssignments, StudyGroup } from '../../domain/types'
import { useI18n } from '../../i18n'
import { StorageError } from '../../storage'
import { useSetRole, useTeamRoles } from '../data/hooks'
import { useErrorToast } from '../data/useErrorText'
import { HelpButton } from '../help/Term'
import { TeamHelper } from '../onboarding/TeamHelper'
import { GroupChoices, GroupLabels } from './GroupChoices'
import { useStudyManagement } from './useStudyManagement'
import { DisplayNameEditor } from '../settings/DisplayNameEditor'
import './management.css'

type Editor =
  { kind: 'group'; group?: StudyGroup } | { kind: 'member'; login: string } | { kind: 'bulk' }

export default function PeoplePage() {
  const { t } = useI18n()
  const confirm = useConfirm()
  const toast = useToast()
  const onError = useErrorToast()
  const { access, canManage, workspace, save, busy } = useStudyManagement()
  const team = useTeamRoles()
  const setRole = useSetRole({ onSuccess: () => toast.info(t('roles.saved')), onError })
  const [picked, setPicked] = useState<string[]>([])
  const [editor, setEditor] = useState<Editor | null>(null)
  const [rename, setRename] = useState<string | null>(null)
  if (workspace.isPending || team.isPending) return <Spinner label={t('common.loading')} />
  if (!workspace.data || !team.data) return <p role="alert">{t('study.loadWorkspaceError')}</p>

  const { members } = team.data
  const renameMember = access.owner && canManage ? members.find(({ login }) => login === rename) : undefined
  const study = workspace.data.study ?? defaultAssignments(workspace.data)
  const canAssign = canManage && access.can('assignRoles')
  const selected = picked.filter((login) => members.some((member) => member.login === login))
  const close = () => setEditor(null)
  const update = (change: (current: StudyAssignments) => StudyAssignments, summary: string) =>
    save(
      (current) => ({ ...current, study: change(current.study ?? defaultAssignments(current)) }),
      summary,
    )
  const changeRole = async (login: string, role: Role) => {
    if (
      await confirm({
        message: t('study.changeRoleConfirm', { login, role: t(`roles.${role}`) }),
        confirmLabel: t('common.save'),
      })
    ) {
      setRole.mutate({ login, role })
    }
  }
  const removeGroup = async (group: StudyGroup) => {
    if (
      await confirm({
        message: t('study.deleteGroupConfirm', { name: group.name }),
        confirmLabel: t('study.deleteGroup'),
        danger: true,
      })
    ) {
      await update(
        (current) => ({ ...current, groups: current.groups.filter(({ id }) => id !== group.id) }),
        'delete study group',
      )
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('nav.people')}</h1>
          <p className="muted small study-page-subtitle">{t('study.peopleSubtitle')}</p>
        </div>
        {canManage && (
          <div className="row wrap">
            <TeamHelper />
            <button className="btn btn-primary" onClick={() => setEditor({ kind: 'group' })}>
              {t('study.newGroup')}
            </button>
          </div>
        )}
      </div>
      <section
        className="card study-management"
        aria-labelledby="study-members"
        id="team"
        data-tour="roles"
      >
        <div className="study-management-head">
          <div className="row">
            <h2 id="study-members">{t('study.membersTitle')}</h2>
            <HelpButton topic="roles" />
          </div>
          {canManage && (
            <div className="row wrap">
              <span className="small muted">
                {t('study.selectedCount', { count: selected.length })}
              </span>
              <button
                type="button"
                className="btn"
                disabled={!selected.length || !study.groups.length || busy}
                onClick={() => setEditor({ kind: 'bulk' })}
              >
                {t('study.addToGroup')}
              </button>
            </div>
          )}
        </div>
        <div
          className="study-table-scroll"
          tabIndex={0}
          role="region"
          aria-labelledby="study-members"
        >
          <table className="study-management-table people-table">
            <thead>
              <tr>
                {canManage && (
                  <th className="study-select-cell" scope="col">
                    <input
                      type="checkbox"
                      aria-label={t('study.selectAllMembers')}
                      checked={Boolean(members.length) && selected.length === members.length}
                      onChange={(event) =>
                        setPicked(event.target.checked ? members.map(({ login }) => login) : [])
                      }
                    />
                  </th>
                )}
                <th scope="col">{t('study.member')}</th>
                <th scope="col">{t('study.groups')}</th>
                <th scope="col">{t('study.role')}</th>
                <th scope="col">{t('study.permissionSummary')}</th>
                {canManage && <th scope="col">{t('study.actions')}</th>}
              </tr>
            </thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.login}>
                  {canManage && (
                    <td className="study-select-cell">
                      <input
                        type="checkbox"
                        aria-label={t('study.selectNamed', { name: member.login })}
                        checked={selected.includes(member.login)}
                        onChange={(event) =>
                          setPicked(
                            event.target.checked
                              ? [...picked, member.login]
                              : picked.filter((login) => login !== member.login),
                          )
                        }
                      />
                    </td>
                  )}
                  <th scope="row">
                    <span className="row study-person">
                      <Avatar member={member} />
                       <strong title={`@${member.login}`}>{memberName(member)}</strong>
                       {access.owner && canManage && <button className="btn btn-ghost btn-sm" type="button"
                         aria-label={`Edit display name for ${member.login}`} onClick={() => setRename(member.login)}>Rename</button>}
                    </span>
                  </th>
                  <td>
                    <GroupLabels
                      groups={study.groups.filter((group) => group.members.includes(member.login))}
                    />
                  </td>
                  <td>
                    {canAssign && !member.owner ? (
                      <select
                        className="input"
                        aria-label={t('roles.roleOf', { login: member.login })}
                        value={member.role}
                        disabled={setRole.isPending}
                        onChange={(event) =>
                          void changeRole(member.login, event.target.value as Role)
                        }
                      >
                        {STUDY_ROLES.map((role) => (
                          <option key={role} value={role}>
                            {t(`roles.${role}`)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="chip">{t(`roles.${member.role}`)}</span>
                    )}
                    {member.owner && (
                      <small className="muted study-owner">{t('roles.owner')}</small>
                    )}
                  </td>
                  <td className="small muted">
                    {t(
                      member.owner
                        ? 'study.ownerSummary'
                        : member.role === 'leader'
                          ? 'study.leaderSummary'
                          : 'study.workerSummary',
                    )}
                  </td>
                  {canManage && (
                    <td>
                      <button
                        className="btn btn-sm"
                        type="button"
                        aria-label={t('study.editMemberGroups', { login: member.login })}
                        onClick={() => setEditor({ kind: 'member', login: member.login })}
                      >
                        {t('study.editGroups')}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="small muted study-management-note">
          {t('study.ownerOnlyRoles')} {t('roles.enforcement')}
        </p>
      </section>
      <section className="card study-management" aria-labelledby="study-group-list">
        <div className="study-management-head">
          <h2 id="study-group-list">{t('study.groups')}</h2>
        </div>
        {study.groups.length === 0 ? (
          <p className="study-management-note small muted">{t('study.noGroupsYet')}</p>
        ) : (
          <ul className="study-group-list">
            {study.groups.map((group) => (
              <li key={group.id}>
                <div>
                  <strong>{group.name}</strong>
                  <p className="muted small">
                    {t('study.groupCounts', {
                      members: group.members.length,
                      projects: group.projectIds.length,
                    })}
                  </p>
                </div>
                {canManage && (
                  <div className="row wrap">
                    <button
                      className="btn btn-sm"
                      aria-label={t('study.renameGroup', { name: group.name })}
                      onClick={() => setEditor({ kind: 'group', group })}
                    >
                      {t('study.rename')}
                    </button>
                    <button
                      className="btn btn-sm btn-ghost"
                      disabled={busy}
                      aria-label={t('study.deleteNamedGroup', { name: group.name })}
                      onClick={() => void removeGroup(group)}
                    >
                      {t('common.delete')}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {canManage && editor?.kind === 'group' && (
        <GroupEditor
          group={editor.group}
          groups={study.groups}
          onClose={close}
          busy={busy}
          onSave={async (name) => {
            const id = editor.group?.id ?? newId()
            if (
              await update(
                (current) => {
                  if (
                    current.groups.some(
                      (group) => group.id !== id && group.name.toLowerCase() === name.toLowerCase(),
                    )
                  )
                    throw new StorageError('conflict')
                  if (editor.group && !current.groups.some((group) => group.id === id))
                    throw new StorageError('conflict')
                  return {
                    ...current,
                    groups: editor.group
                      ? current.groups.map((group) =>
                          group.id === id ? { ...group, name } : group,
                        )
                      : [...current.groups, { id, name, members: [], projectIds: [] }],
                  }
                },
                editor.group ? 'rename study group' : 'create study group',
              )
            )
              close()
          }}
        />
      )}
      {canManage && editor?.kind === 'member' && (
        <MemberGroupEditor
          login={editor.login}
          groups={study.groups}
          onClose={close}
          busy={busy}
          onSave={async (ids) => {
            if (
              await update((current) => {
                if (ids.some((id) => !current.groups.some((group) => group.id === id)))
                  throw new StorageError('conflict')
                return setMemberGroups(current, editor.login, ids)
              }, 'update study group membership')
            )
              close()
          }}
        />
      )}
      {canManage && editor?.kind === 'bulk' && (
        <BulkMemberEditor
          count={selected.length}
          groups={study.groups}
          onClose={close}
          busy={busy}
          onSave={async (id) => {
            if (!selected.length) return
            if (
              await update((current) => {
                if (!current.groups.some((group) => group.id === id))
                  throw new StorageError('conflict')
                return assignMembers(current, id, selected)
              }, 'add members to study group')
            ) {
              setPicked([])
              close()
            }
          }}
        />
      )}
      {renameMember && <Modal title="Edit display name" onClose={() => setRename(null)}>
        <DisplayNameEditor key={renameMember.login} member={renameMember} manage onSaved={() => setRename(null)} />
      </Modal>}
    </>
  )
}

type EditorProps = { groups: StudyGroup[]; onClose: () => void; busy: boolean }

function EditorActions({
  onClose,
  busy,
  disabled,
  label,
}: {
  onClose: () => void
  busy: boolean
  disabled?: boolean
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

function GroupEditor({
  group,
  groups,
  onClose,
  busy,
  onSave,
}: EditorProps & { group?: StudyGroup; onSave: (name: string) => Promise<void> }) {
  const { t } = useI18n()
  const [name, setName] = useState(group?.name ?? '')
  const duplicate = groups.some(
    (existing) =>
      existing.id !== group?.id && existing.name.toLowerCase() === name.trim().toLowerCase(),
  )
  return (
    <Modal
      title={group ? t('study.renameGroup', { name: group.name }) : t('study.newGroup')}
      onClose={onClose}
    >
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy && !duplicate && name.trim()) void onSave(name.trim())
        }}
      >
        <label className="field">
          <span>{t('study.groupName')}</span>
          <input
            className="input"
            required
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        {duplicate && <p className="form-error">{t('study.duplicateName')}</p>}
        <EditorActions
          onClose={onClose}
          busy={busy}
          disabled={duplicate || !name.trim()}
          label={t('study.saveGroup')}
        />
      </form>
    </Modal>
  )
}

function MemberGroupEditor({
  login,
  groups,
  onClose,
  busy,
  onSave,
}: EditorProps & { login: string; onSave: (ids: string[]) => Promise<void> }) {
  const { t } = useI18n()
  const [ids, setIds] = useState(() =>
    groups.filter((group) => group.members.includes(login)).map(({ id }) => id),
  )
  return (
    <Modal title={t('study.editMemberGroups', { login })} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy) void onSave(ids)
        }}
      >
        <GroupChoices groups={groups} value={ids} onChange={setIds} />
        <EditorActions onClose={onClose} busy={busy} label={t('common.save')} />
      </form>
    </Modal>
  )
}

function BulkMemberEditor({
  count,
  groups,
  onClose,
  busy,
  onSave,
}: EditorProps & { count: number; onSave: (id: string) => Promise<void> }) {
  const { t } = useI18n()
  const [id, setId] = useState('')
  return (
    <Modal title={t('study.addToGroup')} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy && id) void onSave(id)
        }}
      >
        <p className="muted small">{t('study.bulkMembersHint', { count })}</p>
        <label className="field">
          <span>{t('study.group')}</span>
          <select
            className="input"
            required
            value={id}
            onChange={(event) => setId(event.target.value)}
          >
            <option value="">{t('study.chooseGroup')}</option>
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </select>
        </label>
        <EditorActions onClose={onClose} busy={busy} disabled={!id} label={t('study.addToGroup')} />
      </form>
    </Modal>
  )
}
