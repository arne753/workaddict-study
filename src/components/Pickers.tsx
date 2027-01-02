import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { isNameTaken } from '../domain/ids'
import { assignedProjectIds } from '../domain/study'
import type { Project, Tag } from '../domain/types'
import { useSessionData } from '../features/auth/AuthContext'
import { useWorkspace } from '../features/data/hooks'
import { useProjectFavorites } from '../features/data/useProjectFavorites'
import { Icon } from './Icon'
import { Popover } from './Popover'

function matches(name: string, q: string) {
  return name.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase())
}

/**
 * Single project selection. Archived projects are hidden from the list but still shown
 * when already selected.
 */
export function ProjectPicker({
  projects,
  value,
  onChange,
  disabled,
  selectedProject,
  requiredLabel,
}: {
  projects: Project[]
  value: string | null
  onChange: (id: string | null) => void
  disabled?: boolean
  selectedProject?: Project
  requiredLabel?: string
}) {
  const { t } = useTranslation()
  const selected = selectedProject ?? projects.find((p) => p.id === value)

  return (
    <Popover
      label={requiredLabel ?? t('stats.project')}
      hasValue={!!selected}
      disabled={disabled}
      hasPopup="dialog"
      restoreFocus
      popClassName="project-picker-pop"
      button={
        <>
          {selected ? (
            <span className="dot" style={{ background: selected.color }} />
          ) : (
            <Icon name="folder" size={16} />
          )}
          <span>{selected ? selected.name : requiredLabel ?? t('stats.project')}</span>
        </>
      }
    >
      {(close) => <ProjectOptions requiredLabel={requiredLabel} projects={projects} value={value} onChange={onChange} close={close} />}
    </Popover>
  )
}

function ProjectOptions({ projects, value, onChange, close, requiredLabel }: {
  requiredLabel?: string
  projects: Project[]
  value: string | null
  onChange: (id: string | null) => void
  close: () => void
}) {
  const { t, i18n } = useTranslation()
  const { user } = useSessionData()
  const workspace = useWorkspace().data
  const ownIds = useMemo(() => workspace && assignedProjectIds(workspace, user.login), [workspace, user.login])
  const favorites = useProjectFavorites()
  const [query, setQuery] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const lastStar = useRef<HTMLButtonElement>(null)
  const projectsInOrder = useMemo(() => projects.filter((project) => !project.archived && matches(project.name, query))
    .sort((first, second) => first.name.localeCompare(second.name, i18n.language) || first.id.localeCompare(second.id)),
  [projects, query, i18n.language])
  const starred = projectsInOrder.filter((project) => favorites.ids.has(project.id) && ownIds?.has(project.id))
  const other = projectsInOrder.filter((project) => !favorites.ids.has(project.id) || !ownIds?.has(project.id))

  useLayoutEffect(() => {
    const star = lastStar.current
    if (star?.isConnected && document.activeElement === document.body) star.focus()
    lastStar.current = null
  }, [favorites.ids])

  function choose(id: string | null) {
    onChange(id)
    close()
  }

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    // The search field can sit inside a form with a valid previous selection.
    // Enter must never implicitly submit that selection while searching.
    if (event.key === 'Enter' && event.target === search.current) {
      event.preventDefault()
      return
    }
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const choices = [...(panel.current?.querySelectorAll<HTMLButtonElement>('[data-project-option]') ?? [])]
    const index = choices.indexOf(event.target as HTMLButtonElement)
    if (event.target !== search.current && index < 0) return
    event.preventDefault()
    if (event.key === 'ArrowUp' && index === 0) search.current?.focus()
    else choices[index < 0 ? (event.key === 'ArrowUp' ? choices.length - 1 : 0) :
      (index + (event.key === 'ArrowDown' ? 1 : -1)) % choices.length]?.focus()
  }

  function row(project: Project) {
    const favorite = favorites.ids.has(project.id)
    return (
      <div className="project-picker-row" key={project.id}>
        <button type="button" className="picker-option" data-project-option aria-pressed={value === project.id}
          onClick={() => choose(project.id)}>
          <span className="dot" style={{ background: project.color }} /><span>{project.name}</span>
        </button>
        {!favorites.readOnly && ownIds?.has(project.id) && (
          <button type="button" className="project-star" disabled={!favorites.loaded} aria-busy={favorites.pendingIds.has(project.id)}
            aria-label={t('favorites.toggle', { project: project.name })} aria-pressed={favorite}
            onClick={(event) => {
              if (document.activeElement === event.currentTarget) lastStar.current = event.currentTarget
              favorites.toggle(project.id)
            }}>
            <Icon name="star" size={18} filled={favorite} />
          </button>
        )}
      </div>
    )
  }

  return (
    <div role="dialog" aria-label={requiredLabel ?? t('stats.project')} onKeyDown={handleKey} ref={panel}>
      <input className="input" autoFocus ref={search} placeholder={t('common.search')} aria-label={t('common.search')}
        value={query} onChange={(event) => setQuery(event.target.value)} />
      {favorites.loadFailed && <div className="project-favorites-error small" role="status">
        {t('favorites.loadFailed')} <button type="button" className="btn btn-ghost" onClick={favorites.retry}>{t('favorites.retry')}</button>
      </div>}
      <div className="picker-list project-picker-list">
        {!requiredLabel && <button type="button" className="picker-option" data-project-option aria-pressed={value === null} onClick={() => choose(null)}>
          <span className="dot" /><span className="muted">{t('common.noProject')}</span>
        </button>}
        {[
          starred.length > 0 && <p className="project-picker-label" key="favorites-heading">{t('favorites.title')}</p>,
          ...starred.map(row),
          other.length > 0 && <p className="project-picker-label" key="other-heading" data-divider={starred.length > 0 || undefined}>{t('favorites.other')}</p>,
          ...other.map(row),
        ]}
      </div>
    </div>
  )
}

/** Multi tag selection with inline creation. */
export function TagPicker({
  tags,
  value,
  onChange,
  onCreate,
  onClose,
  disabled,
}: {
  tags: Tag[]
  value: string[]
  onChange: (ids: string[]) => void
  onCreate?: (name: string) => Promise<string>
  onClose?: () => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const selected = useMemo(() => tags.filter((x) => value.includes(x.id)), [tags, value])
  const visible = tags.filter((x) => (!x.archived || value.includes(x.id)) && matches(x.name, q))
  const canCreate = onCreate && q.trim() !== '' && !isNameTaken(tags, q)

  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id])

  const create = async () => {
    if (!onCreate || !canCreate) return
    setCreating(true)
    try {
      const id = await onCreate(q)
      onChange([...value, id])
      setQ('')
    } finally {
      setCreating(false)
    }
  }

  return (
    <Popover
      label={t('stats.tags')}
      hasValue={selected.length > 0}
      disabled={disabled}
      onClose={onClose}
      button={
        <>
          <Icon name="tag" size={16} />
          <span>
            {selected.length === 0
              ? t('stats.tags')
              : selected.map((x) => x.name).join(', ')}
          </span>
        </>
      }
    >
      {() => (
        <>
          <input
            className="input"
            autoFocus
            placeholder={t('common.search')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                if (canCreate) void create()
                else if (visible[0]) toggle(visible[0].id)
              }
            }}
          />
          <div className="picker-list" role="listbox" aria-multiselectable="true">
            {visible.map((x) => (
              <label key={x.id} className="picker-option" role="option" aria-selected={value.includes(x.id)}>
                <input type="checkbox" checked={value.includes(x.id)} onChange={() => toggle(x.id)} />
                <span>{x.name}</span>
              </label>
            ))}
            {canCreate && (
              <button type="button" className="picker-option" disabled={creating} onClick={create}>
                <Icon name="plus" size={16} />
                <span>{t('common.create', { name: q.trim() })}</span>
              </button>
            )}
          </div>
        </>
      )}
    </Popover>
  )
}

/** Multi-select filter with an "All" state (null). Used on the stats page. */
export function FilterPicker({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: { id: string; label: string; color?: string }[]
  value: string[] | null
  onChange: (v: string[] | null) => void
}) {
  const { t } = useTranslation()
  const isAll = value === null
  const summary = isAll
    ? t('common.all')
    : value.length === 1
      ? (options.find((o) => o.id === value[0])?.label ?? '1')
      : t('common.selectedCount', { count: value.length })

  const toggle = (id: string) => {
    const current = value ?? options.map((o) => o.id)
    const next = current.includes(id) ? current.filter((v) => v !== id) : [...current, id]
    onChange(next.length === options.length ? null : next)
  }

  return (
    <div className="field">
      <span>{label}</span>
      <Popover label={label} hasValue button={<span>{summary}</span>}>
        {() => (
          <div className="picker-list" role="listbox" aria-multiselectable="true" style={{ marginTop: 0 }}>
            <label className="picker-option">
              <input type="checkbox" checked={isAll} onChange={() => onChange(isAll ? [] : null)} />
              <strong>{t('common.all')}</strong>
            </label>
            {options.map((o) => (
              <label key={o.id} className="picker-option">
                <input
                  type="checkbox"
                  checked={isAll || value.includes(o.id)}
                  onChange={() => toggle(o.id)}
                />
                {o.color !== undefined && <span className="dot" style={{ background: o.color }} />}
                <span>{o.label}</span>
              </label>
            ))}
          </div>
        )}
      </Popover>
    </div>
  )
}
