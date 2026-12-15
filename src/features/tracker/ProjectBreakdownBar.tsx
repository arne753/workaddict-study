import { memo, useId, useMemo } from 'react'
import { useTip } from '../../components/InfoTip'
import { formatClock } from '../../domain/time'
import type { Project } from '../../domain/types'
import { useI18n } from '../../i18n'

const exactTime = (ms: number) => formatClock(ms).padStart(8, '0')

type ProjectTime = { id: string | null; ms: number; project?: Project }

function BreakdownTooltip({ login, label, total, parts, listId }: {
  login: string
  label: string
  total: number
  parts: ProjectTime[]
  listId: string
}) {
  const { t, lang } = useI18n()
  const percent = useMemo(() => new Intl.NumberFormat(lang, {
    style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2,
  }), [lang])
  return (
    <>
      <div className="breakdown-heading">
        <strong title={`@${login}`}>{label}</strong>
        <span>{t('study.breakdownTotal', { time: exactTime(total) })}</span>
      </div>
      {parts.length === 0 ? <div>{t('study.breakdownEmpty')}</div> : (
        <ul className="breakdown-list" id={listId}>
          {[...parts].sort((first, second) => second.ms - first.ms).map((part) => (
            <li key={JSON.stringify(part.id)}>
              <span className="breakdown-swatch" aria-hidden="true" style={{ backgroundColor: part.project?.color }} />
              <span>{part.project?.name ?? (part.id === null ? t('common.noProject') : t('study.breakdownUnknown', { id: part.id }))}</span>
              <span>{exactTime(part.ms)}</span>
              <span>{percent.format(part.ms / total)}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

export const ProjectBreakdownBar = memo(function ProjectBreakdownBar({ login, label = login, total, maximum, durations, project }: {
  login: string
  label?: string
  total: number
  maximum: number
  durations: ReadonlyMap<string | null, number>
  project: (id: string | null) => Project | undefined
}) {
  const { t } = useI18n()
  const parts = useMemo(() => [...durations].map(([id, ms]) => ({ id, ms, project: project(id) })), [durations, project])
  const listId = useId()
  const { open, setTrigger, props, onTriggerClick, tip } = useTip<HTMLButtonElement>(
    <BreakdownTooltip login={login} label={label} total={total} parts={parts} listId={listId} />,
    { touch: 'tap', interactive: true, tipClassName: 'breakdown-tip' })
  return (
    <>
      <button type="button" className="team-project-bar" ref={setTrigger}
        aria-label={t('study.breakdownLabel', { login: label })} aria-describedby={props['aria-describedby']} aria-expanded={open}
        onPointerEnter={props.onPointerEnter} onPointerLeave={props.onPointerLeave} onPointerDown={props.onPointerDown}
        onFocus={props.onFocus} onBlur={props.onBlur} onClick={onTriggerClick}
        onKeyDown={(event) => {
          const list = open && document.getElementById(listId)
          if (!list || list.scrollHeight <= list.clientHeight) return
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            list.scrollBy(0, event.key === 'ArrowDown' ? 36 : -36)
          }
        }}>
        <span className="team-project-track" aria-hidden="true">
          {parts.map((part) => (
            <span className="team-project-segment" key={JSON.stringify(part.id)}
              style={{ width: `${100 * part.ms / maximum}%`, backgroundColor: part.project?.color }} />
          ))}
        </span>
      </button>
      {tip}
    </>
  )
})
