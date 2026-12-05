import { useId, useState, type InputHTMLAttributes } from 'react'
import { format, isSameDay } from '../../domain/zoned'
import { ProjectPicker } from '../../components/Pickers'
import { TimeInput } from '../../components/TimeInput'
import {
  durationMs,
  formatHM,
  formatTime,
  isValidDuration,
  moveToDate,
  parseClockTime,
  parseDuration,
  resolveManualTimes,
  type EntrySpan,
  type ManualTimeError,
  type TimeFormat,
} from '../../domain/time'
import { useI18n } from '../../i18n'
import { useSessionData } from '../auth/AuthContext'
import { assignedProjectIds } from '../../domain/study'
import { useWorkspace } from '../data/hooks'
import { usePref } from '../../prefs'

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
}

export function timeFieldsFrom(start: Date, end: Date, f: TimeFormat): TimeFields {
  return {
    date: format(start, 'yyyy-MM-dd'),
    startTime: formatTime(start, f),
    endTime: formatTime(end, f),
    duration: formatHM(durationMs(start, end)),
  }
}

type TimeField = keyof TimeFields
type TimeFormError = ManualTimeError | 'startInFuture' | 'endInFuture'

const errorField: Record<TimeFormError, TimeField> = {
  invalidDate: 'date',
  invalidStart: 'startTime',
  invalidEnd: 'endTime',
  invalidDuration: 'duration',
  startInFuture: 'startTime',
  endInFuture: 'endTime',
}

export function useEntryTimes(initial: () => TimeFields, original?: EntrySpan, running = false) {
  const { timeFormat } = useI18n()
  const [fields, setFields] = useState(initial)
  const [confirmed, setConfirmed] = useState(original)
  const [error, setError] = useState<TimeFormError | null>(null)
  const [mode, setMode] = usePref('manualTimeInput')
  const useDuration = mode === 'duration'

  const change = (field: TimeField, value: string) => {
    setFields((current) => ({ ...current, [field]: value }))
    setError(null)
  }
  const confirm = (field?: TimeField): EntrySpan | null => {
    const previous = confirmed && timeFieldsFrom(confirmed.start, confirmed.end, timeFormat)
    const durationEdited = useDuration && fields.duration !== previous?.duration
    const onlyDateChanged =
      confirmed && previous && fields.date !== previous.date &&
      fields.startTime === previous.startTime && fields.endTime === previous.endTime &&
      !durationEdited
    const span = onlyDateChanged
      ? moveToDate(confirmed.start, confirmed.end, fields.date)
      : resolveManualTimes(
          {
            date: fields.date,
            startTime: fields.startTime,
            ...(durationEdited ? { duration: fields.duration } : { endTime: fields.endTime }),
          },
          undefined,
          confirmed,
        )
    if (!span.ok) {
      if (
        !field || errorField[span.error] === field ||
        (fields.date && fields.startTime && (useDuration ? fields.duration : fields.endTime))
      ) {
        setError(span.error)
      } else if (field === 'startTime' || field === 'endTime') {
        const clock = parseClockTime(fields[field])
        if (clock) {
          change(field, formatTime(Date.UTC(2000, 0, 1, clock.h, clock.m), timeFormat, 'UTC'))
        } else {
          setError(field === 'startTime' ? 'invalidStart' : 'invalidEnd')
        }
      } else if (field === 'duration') {
        const duration = parseDuration(fields.duration)
        if (duration !== null && isValidDuration(duration)) change(field, formatHM(duration))
        else setError('invalidDuration')
      }
      return null
    }
    if (running) {
      const now = Date.now()
      if (span.start.getTime() > now || span.end.getTime() > now) {
        setError(span.start.getTime() > now ? 'startInFuture' : 'endInFuture')
        return null
      }
    }
    setConfirmed(span)
    setFields(timeFieldsFrom(span.start, span.end, timeFormat))
    setError(null)
    return span
  }

  return {
    fields,
    confirmed,
    error,
    useDuration,
    change,
    confirm,
    toggleMode: () => {
      setMode(useDuration ? 'end' : 'duration')
      setError(null)
    },
    reset: (next: TimeFields) => {
      setFields(next)
      setConfirmed(undefined)
      setError(null)
    },
  }
}

export function TimeInputs({
  form,
  disabled,
}: {
  form: ReturnType<typeof useEntryTimes>
  disabled?: boolean
}) {
  const { t, time } = useI18n()
  const { fields, confirmed, error, useDuration, change, confirm, toggleMode } = form
  const errorId = useId()
  const [beforeFocus, setBeforeFocus] = useState<string | null>(null)
  const input = (field: TimeField): InputHTMLAttributes<HTMLInputElement> => {
    const invalid = error !== null && (error === 'invalidDuration' && !useDuration
      ? field === 'endTime'
      : error === 'endInFuture' && useDuration
        ? field === 'duration'
        : errorField[error] === field)
    return {
      disabled,
      value: fields[field],
      'aria-invalid': invalid,
      'aria-describedby': invalid ? errorId : undefined,
      onFocus: (event) => {
        setBeforeFocus(event.currentTarget.value)
        if (field !== 'date') event.currentTarget.select()
      },
      onChange: (event) => change(field, event.target.value),
      onBlur: (event) => {
        if (event.currentTarget.value !== beforeFocus) confirm(field)
        setBeforeFocus(null)
      },
      onKeyDown: (event) => {
        if (event.key === 'Escape' && beforeFocus !== null && beforeFocus !== event.currentTarget.value) {
          event.preventDefault()
          event.stopPropagation()
          change(field, beforeFocus)
        }
      },
    }
  }

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="manual-grid">
        <label className="field field-date">
          <span>{t('manual.date')}</span>
          <input className="input" type="date" {...input('date')} />
        </label>
        <label className="field">
          <span>{t('manual.start')}</span>
          <TimeInput {...input('startTime')} />
        </label>
        {useDuration ? (
          <label className="field">
            <span>{t('manual.duration')}</span>
            <input
              className="input"
              placeholder={t('manual.durationPlaceholder')}
              {...input('duration')}
            />
          </label>
        ) : (
          <label className="field">
            <span>{t('manual.end')}</span>
            <TimeInput {...input('endTime')} />
          </label>
        )}
      </div>
      <div className="row wrap small">
        <button type="button" className="link-btn" onClick={toggleMode} disabled={disabled}>
          {useDuration ? t('manual.useEnd') : t('manual.useDuration')}
        </button>
        <span className="spacer" />
        {error ? (
          <span className="form-error" role="alert" id={errorId}>
            {error === 'startInFuture' ? t('timer.errors.startInFuture') :
              error === 'endInFuture' ? t('team.errors.inFuture') : t(`manual.errors.${error}`)}
          </span>
        ) : confirmed && (
          <span className="muted">
            {t('manual.preview', { duration: formatHM(durationMs(confirmed.start, confirmed.end)) })}
            {useDuration && ` · ${t('manual.end')}: ${time(confirmed.end)}`}
            {!isSameDay(confirmed.start, confirmed.end) && ` · ${t('manual.nextDay')}`}
          </span>
        )}
      </div>
    </div>
  )
}
