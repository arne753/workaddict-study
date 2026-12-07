import { useMemo, useState } from 'react'
import { Modal } from '../../components/Modal'
import { newId } from '../../domain/ids'
import {
  bulkProjectColors, detectDirection, planProjectCreation, planProjectEdit,
  type DraftProject, type ProjectAudience, type ProjectOperation, type ProjectPlan,
} from '../../domain/projectAdmin'
import { nextProjectColor } from '../../domain/projectColor'
import type { ProjectAccess } from '../../domain/study'
import type { StudyGroup, Workspace } from '../../domain/types'
import { useI18n } from '../../i18n'
import { GroupChoices } from './GroupChoices'
import type { BatchKind, BatchSelection } from './ProjectAdminTable'

export type SaveProjectPlan = (plan: ProjectPlan, build: (workspace: Workspace) => ProjectPlan, summary: string) => Promise<boolean>
const editTypes = ['color', 'find', 'addPrefix', 'addSuffix', 'removePrefix', 'removeSuffix', 'replacePrefix', 'replaceSuffix'] as const
const assignTypes = ['exclusive', 'addGroups', 'removeGroups', 'replaceGroups', 'shared', 'auto'] as const

export function HiddenSelection({ count, included, onChange }: { count: number; included: boolean; onChange: (value: boolean) => void }) {
  const { t } = useI18n()
  return count > 0 && <label className="checkbox banner banner-warning bulk-hidden-warning">
    <input type="checkbox" checked={included} onChange={(event) => onChange(event.target.checked)} />
    {t('projectAdmin.includeHidden', { count })}
  </label>
}

function Audience({ audience, groups }: { audience: ProjectAudience; groups: StudyGroup[] }) {
  const { t } = useI18n()
  const labels = groupNames(audience.groupIds, groups)
  if (audience.shared) labels.unshift(t('study.sharedStatus'))
  if (audience.direct.length) labels.push(t('study.individualAccess'))
  return <>{labels.length ? labels.join(' · ') : t('study.noProjectAccess')}</>
}

function groupNames(ids: readonly string[], groups: StudyGroup[]) {
  return groups.filter(({ id }) => ids.includes(id)).map(({ name }) => name)
}

function Actions({ busy, disabled, onClose, label }: { busy: boolean; disabled?: boolean; onClose: () => void; label: string }) {
  const { t } = useI18n()
  return <div className="modal-actions">
    <button type="button" className="btn" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
    <button type="submit" className="btn btn-primary" disabled={busy || disabled}>{label}</button>
  </div>
}

function EditPreview({ plan, groups, kind }: { plan: ProjectPlan; groups: StudyGroup[]; kind: Exclude<BatchKind, 'delete'> }) {
  const { t } = useI18n()
  return <>
    <div className="row wrap bulk-preview-head">
      <h3>{t('projectAdmin.preview')}</h3>
      <span className="muted small" role="status">{t('projectAdmin.changes', { count: plan.changed })}</span>
    </div>
    {plan.issue && <p className="form-error" role="alert">{t(`projectAdmin.issue_${plan.issue}`)}</p>}
    {plan.rows.length > 0 && <div className="study-table-scroll bulk-preview-table" tabIndex={0} role="region" aria-label={t('projectAdmin.preview')}>
      <table className="study-management-table">
        <thead><tr><th scope="col">{t('study.projectName')}</th><th scope="col">{t('projectAdmin.before')}</th>
          <th scope="col">{t('projectAdmin.after')}</th><th scope="col">{t('study.timerStatus')}</th></tr></thead>
        <tbody>{plan.rows.map(({ id, before, after, beforeAccess, afterAccess, issue, skipped }) => {
          if (!before || !beforeAccess) return null
          const value = (stage: typeof after, audience: ProjectAudience) => kind === 'assign'
            ? <Audience audience={audience} groups={groups} />
            : kind === 'edit' && stage.color !== (stage === before ? after : before).color
              ? <span className="row"><span className="study-project-color" style={{ backgroundColor: stage.color }} />{stage.color}</span>
              : kind === 'edit' ? stage.name : t(stage.archived ? 'common.archived' : 'study.projectActive')
          return <tr key={id}><th scope="row">{before.name}</th><td>{value(before, beforeAccess)}</td><td>{value(after, afterAccess)}</td>
            <td className={issue ? 'form-error' : 'muted small'}>{issue ? t(`projectAdmin.issue_${issue}`) : skipped ? t(`projectAdmin.skip_${skipped}`) : '—'}</td></tr>
        })}</tbody>
      </table>
    </div>}
  </>
}

export function BulkEditProjects({ kind, selection, workspace, groups, busy, failed, onClose, save }: {
  kind: Exclude<BatchKind, 'delete'>
  selection: BatchSelection
  workspace: Workspace
  groups: StudyGroup[]
  busy: boolean
  failed: boolean
  onClose: () => void
  save: SaveProjectPlan
}) {
  const { t } = useI18n()
  const [includeHidden, setIncludeHidden] = useState(false)
  const [type, setType] = useState<ProjectOperation['type']>(kind === 'edit' ? 'color' : kind === 'assign' ? 'exclusive' : kind)
  const [color, setColor] = useState(() => nextProjectColor(workspace))
  const [text, setText] = useState('')
  const [replacement, setReplacement] = useState('')
  const [groupIds, setGroupIds] = useState<string[]>([])
  const operation: ProjectOperation = type === 'color' ? { type, color } :
    type === 'archive' || type === 'unarchive' || type === 'auto' || type === 'shared' ? { type } :
    type === 'addGroups' || type === 'removeGroups' || type === 'replaceGroups' || type === 'exclusive' ? { type, groupIds } :
    { type, text, replacement }
  const ids = includeHidden ? [...selection.matching, ...selection.hidden] : selection.matching
  const build = (current: Workspace) => planProjectEdit(current, ids, operation)
  const plan = build(workspace)
  const modes = kind === 'edit' ? editTypes : kind === 'assign' ? assignTypes : []
  return (
    <Modal title={t(`projectAdmin.action_${kind}`)} onClose={onClose} dismissible={!busy} wide>
      <form className="stack" onSubmit={(event) => {
        event.preventDefault()
        if (plan.valid && !busy) void save(plan, build, `bulk projects: ${type}`)
      }}>
        <HiddenSelection count={selection.hidden.length} included={includeHidden} onChange={setIncludeHidden} />
        {modes.length > 0 && <label className="field"><span>{t('projectAdmin.operation')}</span>
          <select className="select" value={type} onChange={(event) => setType(event.target.value as ProjectOperation['type'])}>
            {modes.map((mode) => <option value={mode} key={mode}>{t(`projectAdmin.operation_${mode}`)}</option>)}
          </select>
        </label>}
        {kind === 'assign' && <p className="small muted">{t(type === 'auto' ? 'projectAdmin.autoHint' : type === 'exclusive' || type === 'shared'
          ? 'study.replaceProjectAccessHint' : 'projectAdmin.groupOnlyHint')}</p>}
        {type === 'archive' && <p className="small muted">{t('projectAdmin.archiveHint')}</p>}
        {'groupIds' in operation && <GroupChoices groups={groups} value={groupIds} onChange={setGroupIds} />}
        {type === 'color' && <label className="row"><input type="color" value={color} onChange={(event) => setColor(event.target.value)} />{t('study.projectColor')}</label>}
        {'text' in operation && <div className="bulk-field-pair">
          <label className="field"><span>{t(type === 'find' ? 'projectAdmin.find' : type.endsWith('Prefix') ? 'projectAdmin.prefix' : 'projectAdmin.suffix')}</span>
            <input className="input" value={text} onChange={(event) => setText(event.target.value)} />
          </label>
          {(type === 'find' || type.startsWith('replace')) && <label className="field"><span>{t('projectAdmin.replacement')}</span>
            <input className="input" value={replacement} onChange={(event) => setReplacement(event.target.value)} />
          </label>}
        </div>}
        <EditPreview plan={plan} groups={groups} kind={kind} />
        {failed && <p className="form-error" role="alert">{t('projectAdmin.commitFailed')}</p>}
        <Actions onClose={onClose} busy={busy} disabled={!plan.valid} label={t('projectAdmin.apply', { count: plan.changed })} />
      </form>
    </Modal>
  )
}

const MAX_DRAFTS = 500
type CreateProps = { workspace: Workspace; groups: StudyGroup[]; busy: boolean; failed: boolean; onClose: () => void; save: SaveProjectPlan }

export function BulkCreateProjects(props: CreateProps) {
  const { t } = useI18n()
  const { onClose, busy, groups, workspace } = props
  const [text, setText] = useState('')
  const [prefix, setPrefix] = useState('')
  const [suffix, setSuffix] = useState('')
  const [color, setColor] = useState(() => nextProjectColor(workspace))
  const [distinct, setDistinct] = useState(true)
  const [mode, setMode] = useState<'auto' | 'shared' | 'groups'>('auto')
  const [groupIds, setGroupIds] = useState<string[]>([])
  const [drafts, setDrafts] = useState<DraftProject[]>()
  const tooMany = text.split(/\r?\n/, MAX_DRAFTS + 1).length > MAX_DRAFTS
  function makeDrafts() {
    const lines = text.split(/\r?\n/)
    const colors = distinct ? bulkProjectColors(workspace, lines.length) : []
    setDrafts(lines.map((line, index) => {
      const name = line.trim() ? [prefix.trim(), line.trim(), suffix.trim()].filter(Boolean).join(' ') : ''
      const detectedGroup = detectDirection(name, groups).groupId
      const access: ProjectAccess | null = mode === 'shared' ? { mode } : mode === 'groups' ? { mode, groupIds } :
        detectedGroup ? { mode: 'groups', groupIds: [detectedGroup] } : null
      return { id: newId(), name, color: colors[index] ?? color, access }
    }))
  }
  return <Modal title={t('projectAdmin.createTitle')} onClose={onClose} dismissible={!busy} wide>
    {drafts ? <CreatePreview {...props} drafts={drafts} setDrafts={setDrafts} back={() => setDrafts(undefined)} /> : (
      <form className="stack" onSubmit={(event) => { event.preventDefault(); if (!tooMany && text.trim()) makeDrafts() }}>
        <label className="field"><span>{t('projectAdmin.pasteNames')}</span>
          <textarea className="input" rows={7} value={text} onChange={(event) => setText(event.target.value)} />
        </label>
        <div className="bulk-field-pair">
          <label className="field"><span>{t('projectAdmin.commonPrefix')}</span><input className="input" value={prefix} onChange={(event) => setPrefix(event.target.value)} /></label>
          <label className="field"><span>{t('projectAdmin.commonSuffix')}</span><input className="input" value={suffix} onChange={(event) => setSuffix(event.target.value)} /></label>
          <label className="field"><span>{t('study.projectAccess')}</span><select className="select" value={mode} onChange={(event) => setMode(event.target.value as typeof mode)}>
            <option value="auto">{t('projectAdmin.operation_auto')}</option><option value="shared">{t('study.access_shared')}</option><option value="groups">{t('study.access_groups')}</option>
          </select></label>
          <div className="field"><span>{t('study.projectColor')}</span><label className="checkbox"><input type="checkbox" checked={distinct} onChange={(event) => setDistinct(event.target.checked)} />{t('projectAdmin.distinctColors')}</label>
            {!distinct && <label className="row small"><input type="color" value={color} onChange={(event) => setColor(event.target.value)} />{t('projectAdmin.commonColor')}</label>}
          </div>
        </div>
        {mode === 'groups' && <GroupChoices groups={groups} value={groupIds} onChange={setGroupIds} />}
        {mode === 'auto' && <p className="small muted">{t('projectAdmin.createAutoHint')}</p>}
        {tooMany && <p className="form-error" role="alert">{t('projectAdmin.tooManyDrafts', { count: MAX_DRAFTS })}</p>}
        <Actions busy={busy} disabled={tooMany || !text.trim()} onClose={onClose} label={t('projectAdmin.preview')} />
      </form>
    )}
  </Modal>
}

function CreatePreview({ workspace, groups, busy, failed, onClose, save, drafts, setDrafts, back }: CreateProps & {
  drafts: DraftProject[]; setDrafts: (drafts: DraftProject[]) => void; back: () => void
}) {
  const { t } = useI18n()
  const plan = useMemo(() => planProjectCreation(workspace, drafts), [workspace, drafts])
  const byId = new Map(plan.rows.map((row) => [row.id, row]))
  const empty = drafts.filter(({ name }) => !name.trim()).length
  function change(id: string, patch: Partial<DraftProject>) {
    setDrafts(drafts.map((draft) => draft.id === id ? { ...draft, ...patch } : draft))
  }
  return (
    <form className="stack" onSubmit={(event) => {
      event.preventDefault()
      if (!busy && plan.valid) void save(plan, (current) => planProjectCreation(current, drafts), 'bulk projects: create')
    }}>
      <div className="row wrap bulk-preview-head"><h3>{t('projectAdmin.preview')}</h3>
        <span className="small muted">{t('projectAdmin.draftCount', { count: drafts.length })}</span>
        {empty > 0 && <button className="link-btn small" type="button" onClick={() => setDrafts(drafts.filter(({ name }) => Boolean(name.trim())))}>{t('projectAdmin.removeBlank', { count: empty })}</button>}
      </div>
      <div className="study-table-scroll bulk-preview-table bulk-create-table" tabIndex={0} role="region" aria-label={t('projectAdmin.preview')}>
        <table className="study-management-table">
          <thead><tr><th scope="col">{t('study.projectName')}</th><th scope="col">{t('study.projectColor')}</th>
            <th scope="col">{t('projectAdmin.studyCodes')}</th><th scope="col">{t('study.projectAccess')}</th><th scope="col">{t('study.timerStatus')}</th></tr></thead>
          <tbody>{drafts.map(({ id, name, color, access }, index) => {
            const number = index + 1
            const direction = detectDirection(name, groups)
            const row = byId.get(id)
            return <tr key={id}>
              <td><input className="input" aria-label={t('projectAdmin.rowName', { number })} autoFocus={index === 0} value={name} onChange={(event) => change(id, { name: event.target.value })} /></td>
              <td><input type="color" aria-label={t('projectAdmin.rowColor', { number })} value={color} onChange={(event) => change(id, { color: event.target.value })} /></td>
              <td className="small">{direction.matches.join(' / ') || '—'}{direction.issue && <div className="muted">{t(`projectAdmin.skip_${direction.issue}`)}</div>}
                {direction.groupId && <button type="button" className="link-btn small" onClick={() => change(id, { access: { mode: 'groups', groupIds: [direction.groupId!] } })}>{t('projectAdmin.useDetected')}</button>}
              </td>
              <td><select className="select" aria-label={t('projectAdmin.rowAccess', { number })} value={access?.mode ?? ''} onChange={(event) => change(id, { access: event.target.value === 'shared'
                ? { mode: 'shared' } : event.target.value === 'groups' ? { mode: 'groups', groupIds: [] } : null })}>
                <option value="">{t('projectAdmin.chooseAccess')}</option><option value="shared">{t('projectAdmin.previewShared')}</option><option value="groups">{t('projectAdmin.filter_exclusive')}</option>
              </select>
              {access?.mode === 'groups' && <details className="bulk-row-groups"><summary className="small">{groupNames(access.groupIds, groups).join(', ') || t('projectAdmin.chooseGroups')}</summary>
                <GroupChoices groups={groups} value={access.groupIds} onChange={(groupIds) => change(id, { access: { mode: 'groups', groupIds } })} />
              </details>}</td>
              <td className="small"><span className={row?.issue ? 'form-error' : 'muted'}>{row?.issue ? t(`projectAdmin.issue_${row.issue}`) : t('projectAdmin.valid')}</span>
                <button className="link-btn small bulk-remove" type="button" aria-label={t('projectAdmin.removeRow', { number })} onClick={() => setDrafts(drafts.filter((draft) => draft.id !== id))}>{t('projectAdmin.remove')}</button>
              </td>
            </tr>
          })}</tbody>
        </table>
      </div>
      {failed && <p className="form-error" role="alert">{t('projectAdmin.commitFailed')}</p>}
      <div className="bulk-create-footer"><button type="button" className="link-btn small" disabled={busy} onClick={back}>{t('projectAdmin.backToPaste')}</button>
        <Actions onClose={onClose} busy={busy} disabled={!plan.valid} label={t('projectAdmin.createCount', { count: drafts.length })} />
      </div>
    </form>
  )
}
