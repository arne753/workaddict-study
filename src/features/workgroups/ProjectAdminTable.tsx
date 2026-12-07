import { useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { TipButton } from '../../components/InfoTip'
import {
  defaultProjectFilters, directionCodes, directionGroups, matchesProject, NO_DIRECTION,
  projectAudiences, suggestedCodes, type ProjectFilters,
} from '../../domain/projectAdmin'
import { assignedProjectIds, defaultAssignments } from '../../domain/study'
import type { Project, Workspace } from '../../domain/types'
import { useI18n } from '../../i18n'
import { GroupLabels } from './GroupChoices'

const PAGE_SIZE = 40
export type BatchKind = 'edit' | 'assign' | 'archive' | 'unarchive' | 'delete'
export type BatchSelection = { matching: string[]; hidden: string[] }

export function ProjectAdminTable({ workspace, login, manage, canDelete, picked, setPicked, onEdit, onBatch }: {
  workspace: Workspace
  login: string
  manage: boolean
  canDelete: boolean
  picked: Set<string>
  setPicked: Dispatch<SetStateAction<Set<string>>>
  onEdit: (project: Project) => void
  onBatch: (kind: BatchKind, selection: BatchSelection) => void
}) {
  const { t } = useI18n()
  const [filters, setFilters] = useState<ProjectFilters>({ ...defaultProjectFilters, status: 'active' })
  const [page, setPage] = useState(0)
  const study = useMemo(() => workspace.study ?? defaultAssignments(workspace), [workspace])
  const audience = useMemo(() => projectAudiences(study), [study])
  const available = useMemo(() => {
    const assigned = assignedProjectIds(workspace, login)
    return workspace.projects.filter(({ id }) => manage || assigned.has(id))
      .sort((first, second) => first.name.localeCompare(second.name))
  }, [workspace, login, manage])
  const codes = useMemo(() => [...directionCodes, ...suggestedCodes(available)], [available])
  const matching = useMemo(() => available.filter((project) => matchesProject(project, audience(project.id), filters)),
    [available, audience, filters])
  const groupById = useMemo(() => new Map(study.groups.map((group) => [group.id, group])), [study.groups])
  const pageCount = Math.max(1, Math.ceil(matching.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount - 1)
  const visible = matching.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE)
  const matchingIds = new Set(matching.map(({ id }) => id))
  const selectedIds = available.filter(({ id }) => picked.has(id)).map(({ id }) => id)
  const selection = { matching: selectedIds.filter((id) => matchingIds.has(id)), hidden: selectedIds.filter((id) => !matchingIds.has(id)) }
  const visibleSelected = visible.filter(({ id }) => picked.has(id)).length
  const checked = visible.length > 0 && visibleSelected === visible.length
  const partial = visibleSelected > 0 && !checked
  const change = (patch: Partial<ProjectFilters>) => { setFilters({ ...filters, ...patch }); setPage(0) }
  const select = (projects: Project[], value: boolean) => setPicked((previous) => {
    const next = new Set(previous)
    for (const { id } of projects) if (value) next.add(id); else next.delete(id)
    return next
  })

  return (
    <section className="card study-management" aria-labelledby="study-projects" data-tour="work-groups">
      <div className="study-management-head"><h2 id="study-projects">{t(manage ? 'study.academicSubjects' : 'study.yourSubjects')}</h2></div>
      <div className="bulk-filters">
        <div className="bulk-filter-row">
          <label className="field bulk-search"><span>{t('study.searchProjects')}</span>
            <input className="input" type="search" value={filters.search} placeholder={t('study.searchProjects')}
              onChange={(event) => change({ search: event.target.value })} />
          </label>
          <label className="field"><span>{t('projectAdmin.searchMode')}</span>
            <select className="select" value={filters.searchMode} onChange={(event) => change({ searchMode: event.target.value as ProjectFilters['searchMode'] })}>
              {(['name', 'prefix', 'suffix'] as const).map((mode) => <option key={mode} value={mode}>{t(`projectAdmin.search_${mode}`)}</option>)}
            </select>
          </label>
          <label className="field"><span>{t('study.group')}</span>
            <select className="select" value={filters.group} onChange={(event) => change({ group: event.target.value })}>
              <option value="">{t('projectAdmin.allGroups')}</option>
              {study.groups.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
            </select>
          </label>
          <label className="field"><span>{t('study.timerStatus')}</span>
            <select className="select" value={filters.status} onChange={(event) => change({ status: event.target.value as ProjectFilters['status'] })}>
              <option value="all">{t('projectAdmin.allStatuses')}</option>
              <option value="active">{t('study.projectActive')}</option>
              <option value="archived">{t('common.archived')}</option>
            </select>
          </label>
          <label className="field"><span>{t('study.projectAccess')}</span>
            <select className="select" value={filters.access} onChange={(event) => change({ access: event.target.value as ProjectFilters['access'] })}>
              {(['all', 'shared', 'exclusive', 'individual', 'unassigned'] as const).map((mode) => <option key={mode} value={mode}>{t(`projectAdmin.filter_${mode}`)}</option>)}
            </select>
          </label>
          <button type="button" className="btn btn-sm" onClick={() => change(defaultProjectFilters)}>{t('projectAdmin.resetFilters')}</button>
        </div>
        <div className="row wrap bulk-codes" role="group" aria-label={t('projectAdmin.studyCodes')}>
          <span className="small muted">{t('projectAdmin.studyCodes')}</span>
          {[...codes, NO_DIRECTION].map((code) => {
            const label = code === NO_DIRECTION ? t('projectAdmin.noRecognizedCode') : code
            const tip = directionGroups[code as keyof typeof directionGroups]
            const props = {
              className: 'btn btn-sm bulk-code',
              'aria-pressed': filters.codes.includes(code),
              onClick: () => change({ codes: filters.codes.includes(code) ? filters.codes.filter((item) => item !== code) : [...filters.codes, code] }),
            }
            return tip ? <TipButton key={code} tip={tip} aria-label={label} {...props}>{label}</TipButton>
              : <button key={code} type="button" {...props}>{label}</button>
          })}
        </div>
      </div>
      <div className="bulk-selection" aria-label={t('projectAdmin.selection')}>
        <div className="row wrap bulk-selection-summary">
          <span role="status" className="small bulk-counts">
            {t('projectAdmin.matches', { count: matching.length })}
            {manage && <> · {t('projectAdmin.selected', { count: selectedIds.length })}</>}
            {selection.hidden.length > 0 && <> · <strong>{t('projectAdmin.hidden', { count: selection.hidden.length })}</strong></>}
          </span>
          {manage && (
            <>
              <button type="button" className="link-btn small" disabled={!matching.length || selection.matching.length === matching.length}
                onClick={() => select(matching, true)}>{t('projectAdmin.selectMatching', { count: matching.length })}</button>
              {selectedIds.length > 0 && <button type="button" className="link-btn small" onClick={() => setPicked(new Set())}>{t('projectAdmin.clearSelection')}</button>}
            </>
          )}
        </div>
        {manage && selectedIds.length > 0 && <div className="row wrap bulk-toolbar" role="group" aria-label={t('projectAdmin.actions')}>
          {(canDelete ? ['edit', 'assign', 'archive', 'unarchive', 'delete'] as const : ['edit', 'assign', 'archive', 'unarchive'] as const).map((kind) => (
            <button key={kind} type="button" className={`btn btn-sm${kind === 'delete' ? ' bulk-danger' : ''}`}
              onClick={() => onBatch(kind, selection)}>{t(`projectAdmin.action_${kind}`)}</button>
          ))}
        </div>}
      </div>
      <div className="study-table-scroll" tabIndex={0} role="region" aria-labelledby="study-projects">
        <table className="study-management-table projects-table">
          <thead><tr>
            {manage && <th className="study-select-cell" scope="col">
              <input type="checkbox" aria-label={t('projectAdmin.selectVisible')} aria-checked={partial ? 'mixed' : checked}
                ref={(input) => { if (input) input.indeterminate = partial }} checked={checked} disabled={!visible.length}
                onChange={(event) => select(visible, event.target.checked)} />
            </th>}
            <th scope="col">{t('study.projectName')}</th><th scope="col">{t('study.groups')}</th>
            <th scope="col">{t('study.projectAccess')}</th><th scope="col">{t('study.timerStatus')}</th>
            {manage && <th scope="col">{t('study.actions')}</th>}
          </tr></thead>
          <tbody>{visible.map((project) => {
            const { id, name, color, archived } = project
            const { groupIds, direct, shared } = audience(id)
            const groups = groupIds.flatMap((id) => groupById.get(id) ?? [])
            const audienceLabel = shared ? 'sharedStatus' : direct.length ? 'individualAccess' : groups.length ? 'groupStatus' : 'noProjectAccess'
            return (
              <tr key={id}>
                {manage && <td className="study-select-cell"><input type="checkbox" aria-label={t('study.selectNamed', { name })}
                  checked={picked.has(id)} onChange={(event) => select([project], event.target.checked)} /></td>}
                <th scope="row"><span className="row study-project-name"><span aria-hidden="true" className="study-project-color" style={{ backgroundColor: color }} /><strong>{name}</strong></span></th>
                <td><GroupLabels groups={groups} /></td>
                <td><span className="chip" data-shared={shared || undefined}>{t(`study.${audienceLabel}`)}</span></td>
                <td className="small muted">{t(archived ? 'common.archived' : 'study.projectActive')}</td>
                {manage && <td><button className="btn btn-sm" type="button" aria-label={t('study.editProject', { name })} onClick={() => onEdit(project)}>{t('study.edit')}</button></td>}
              </tr>
            )
          })}</tbody>
        </table>
      </div>
      {!visible.length && <p className="study-management-note small muted">{t('study.noProjectsShown')}</p>}
      {pageCount > 1 && <div className="row wrap bulk-pagination" aria-label={t('projectAdmin.pages')}>
        <button type="button" className="btn btn-sm" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>{t('projectAdmin.previous')}</button>
        <span className="small muted">{t('projectAdmin.page', { page: currentPage + 1, total: pageCount })}</span>
        <button type="button" className="btn btn-sm" disabled={currentPage + 1 === pageCount} onClick={() => setPage(currentPage + 1)}>{t('projectAdmin.next')}</button>
      </div>}
    </section>
  )
}
