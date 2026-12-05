import { format, isSameDay } from '../../domain/zoned'
import { ProjectPicker } from '../../components/Pickers'
import { TimeInput } from '../../components/TimeInput'
import {
  durationMs,
  formatHM,
  formatTime,
  resolveManualTimes,
  type ManualTimeResult,
  type TimeFormat,
} from '../../domain/time'
import { useI18n } from '../../i18n'
import { useSessionData } from '../auth/AuthContext'
import { assignedProjectIds } from '../../domain/study'
import { useWorkspace } from '../data/hooks'

export interface WorkFields {
  description: string
  projectId: string | null
}

export function AssignedProjectPicker({
  value,
  onChange,
  disabled,
  logins,
}: {
  value: Pick<WorkFields, 'projectId'>
  onChange: (patch: Partial<WorkFields>) => void
  disabled?: boolean
  logins?: string[]
}) {
  const ws = useWorkspace().data
  const { user } = useSessionData()
  const assignments = ws?.study && (logins?.length ? logins : [user.login]).map((login) => assignedProjectIds(ws, login))
  const projects = (ws?.projects ?? []).filter((project) =>
    project.id === value.projectId || !assignments || assignments.every((ids) => ids.has(project.id)),
  )
  return (
    <ProjectPicker
      projects={projects}
      value={value.projectId}
      onChange={(projectId) => onChange({ projectId })}
      disabled={disabled}
    />
  )
}

export interface TimeFields {
  date: string
  startTime: string
  endTime: string
  duration: string
  useDuration: boolean
}

export function timeFieldsFrom(start: Date, end: Date, f: TimeFormat): TimeFields {
  return {
    date: format(start, 'yyyy-MM-dd'),
    startTime: formatTime(start, f),
    endTime: formatTime(end, f),
    duration: formatHM(durationMs(start, end)),
    useDuration: false,
  }
}

/** Whether the user edited the times shown from `initial` (only the active end-or-duration counts). */
export function timesChanged(times: TimeFields, initial: TimeFields): boolean {
  return (
    times.date !== initial.date ||
    times.startTime !== initial.startTime ||
    (times.useDuration ? times.duration !== initial.duration : times.endTime !== initial.endTime)
  )
}

/**
 * The times to save: exact `start`/`end` (second precision) unless the user edited the fields
 * (minute-rounded fields could otherwise turn a sub-minute span into 0 h or 24 h).
 */
export function resolveEditedTimes(
  times: TimeFields,
  initial: TimeFields,
  start: Date,
  end: Date,
): ManualTimeResult {
  return timesChanged(times, initial)
    ? resolveTimeFields(times)
    : { ok: true, start, end, overnight: !isSameDay(start, end) }
}

export function resolveTimeFields(f: TimeFields): ManualTimeResult {
  return f.useDuration
    ? resolveManualTimes({ date: f.date, startTime: f.startTime, duration: f.duration })
    : resolveManualTimes({ date: f.date, startTime: f.startTime, endTime: f.endTime })
}

/** Date, start and end-or-duration inputs with a live duration preview. */
export function TimeInputs({
  value,
  onChange,
  showErrors,
  resolved,
}: {
  value: TimeFields
  onChange: (patch: Partial<TimeFields>) => void
  showErrors: boolean
  /** Overrides the result derived from `value` (e.g. exact times of an unedited entry). */
  resolved?: ManualTimeResult
}) {
  const { t } = useI18n()
  const result = resolved ?? resolveTimeFields(value)
  const error = !result.ok ? result.error : null

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="manual-grid">
        <label className="field field-date">
          <span>{t('manual.date')}</span>
          <input
            className="input"
            type="date"
            required
            value={value.date}
            onChange={(e) => onChange({ date: e.target.value })}
          />
        </label>
        <label className="field">
          <span>{t('manual.start')}</span>
          <TimeInput
            required
            value={value.startTime}
            aria-invalid={showErrors && error === 'invalidStart'}
            onChange={(e) => onChange({ startTime: e.target.value })}
          />
        </label>
        {value.useDuration ? (
          <label className="field">
            <span>{t('manual.duration')}</span>
            <input
              className="input"
              inputMode="decimal"
              placeholder={t('manual.durationPlaceholder')}
              value={value.duration}
              aria-invalid={showErrors && error === 'invalidDuration'}
              onChange={(e) => onChange({ duration: e.target.value })}
            />
          </label>
        ) : (
          <label className="field">
            <span>{t('manual.end')}</span>
            <TimeInput
              value={value.endTime}
              aria-invalid={showErrors && error !== null && error !== 'invalidStart'}
              onChange={(e) => onChange({ endTime: e.target.value })}
            />
          </label>
        )}
      </div>
      <div className="row wrap small">
        <button
          type="button"
          className="link-btn"
          onClick={() => onChange({ useDuration: !value.useDuration })}
        >
          {value.useDuration ? t('manual.useEnd') : t('manual.useDuration')}
        </button>
        <span className="spacer" />
        {result.ok ? (
          <span className="muted">
            {t('manual.preview', { duration: formatHM(durationMs(result.start, result.end)) })}
            {result.overnight && ` · ${t('manual.nextDay')}`}
          </span>
        ) : (
          showErrors && <span className="form-error">{t(`manual.errors.${result.error}`)}</span>
        )}
      </div>
    </div>
  )
}
