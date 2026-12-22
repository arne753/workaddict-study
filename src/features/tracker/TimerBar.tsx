import { format } from '../../domain/zoned'
import { useState, type FormEvent } from 'react'
import { Icon } from '../../components/Icon'
import { useConfirm } from '../../components/Modal'
import { Popover } from '../../components/Popover'
import { useToast } from '../../components/Toasts'
import { newId } from '../../domain/ids'
import { formatClock, resolveTimerStart } from '../../domain/time'
import type { RunningTimer, TimeEntry } from '../../domain/types'
import { useI18n } from '../../i18n'
import { useSessionData } from '../auth/AuthContext'
import {
  useAccess,
  useDiscardTimer,
  useMembers,
  useSaveEntries,
  useSaveEntry,
  useUpdateTimer,
} from '../data/hooks'
import { useErrorText, useErrorToast } from '../data/useErrorText'
import {
  AssignedProjectPicker,
  TimeInputs,
  timeFieldsFrom,
  useEntryTimes,
  type TimeFields,
  type WorkFields,
} from './EntryFields'
import { InlineEdit } from './InlineFields'
import { usePref } from '../../prefs'
import { useNow } from './useNow'
import { useTimerActions } from './useTimerActions'
import { useTimerDescription } from './useTimerDescription'
import { DescriptionStatus } from './DescriptionStatus'
import { TipButton } from '../../components/InfoTip'

const EMPTY: WorkFields = { description: '', projectId: null }

/** "Running since 09:12" with the start time editable in place. */
function TimerStart({ timer }: { timer: RunningTimer }) {
  const { t, time } = useI18n()
  const { adapter } = useSessionData()
  const onError = useErrorToast()
  const errorText = useErrorText()
  const update = useUpdateTimer(timer.id)
  const [editing, setEditing] = useState(false)
  const start = new Date(timer.start)

  const commit = async (value: string): Promise<string | null> => {
    const r = resolveTimerStart(start, value, new Date())
    if (!r.ok) return t(`timer.errors.${r.error}`)
    try {
      return await update.mutateAsync({ start: r.start.toISOString() }) ? null : t('timer.alreadyStopped')
    } catch (e) {
      onError(e)
      return errorText(e)
    }
  }

  return (
    <span className="small muted timer-since">
      {t('timer.runningSinceLabel')}{' '}
      <InlineEdit
        type="time"
        editable={timer.id !== 'pending' && !adapter.readOnly}
        editing={editing}
        onStart={() => setEditing(true)}
        onDone={() => setEditing(false)}
        display={time(start)}
        initial={time(start)}
        label={t('timer.editStart')}
        onCommit={commit}
      />
    </span>
  )
}

function RunningTimerView({ timer }: { timer: RunningTimer }) {
  const { t } = useI18n()
  const confirm = useConfirm()
  const onError = useErrorToast()
  const { stopTimer, busy } = useTimerActions()
  const { adapter } = useSessionData()
  const update = useUpdateTimer(timer.id)
  const discard = useDiscardTimer({ onError })
  const pending = timer.id === 'pending'
  const description = useTimerDescription(timer)

  return (
    <>
      <div className="timer-main timer-session">
        <div className="timer-work">
          <div className="row wrap study-description">
            <input
              {...description.input}
              className="input desc-input"
              placeholder={t('timer.placeholder')}
              aria-label={t('timer.placeholder')}
              disabled={pending || adapter.readOnly}
            />
            <DescriptionStatus saving={description.saving} error={description.error} />
          </div>
          <div className="timer-meta" aria-busy={update.isPending}>
            <AssignedProjectPicker
              value={timer}
              disabled={pending || adapter.readOnly}
              onChange={(patch) => update.mutate(patch, { onError })}
            />
          </div>
          <TimerStart timer={timer} />
        </div>
        <div className="timer-controls">
          <TipButton
            className="btn btn-icon"
            tip={t('timer.discard')}
            disabled={busy || pending || adapter.readOnly}
            onClick={async () => {
              if (
                await confirm({
                  message: t('timer.discardConfirm'),
                  confirmLabel: t('timer.discard'),
                })
              )
                discard.mutate({ kind: 'discard', timerId: timer.id })
            }}
          >
            <Icon name="trash" />
          </TipButton>
          <TimerClock start={timer.start} />
          <button
            className="btn btn-danger btn-lg"
            onClick={stopTimer}
            disabled={busy || pending || adapter.readOnly}
          >
            <Icon name="stop" size={16} filled />
            {t('timer.stop')}
          </button>
        </div>
      </div>
    </>
  )
}

function TimerClock({ start }: { start: string }) {
  const now = useNow()
  return <span className="timer-clock">{formatClock(now - Date.parse(start))}</span>
}

interface DraftProps {
  /** Description and project shared by the timer and manual forms. */
  draft: WorkFields
  setDraft: (draft: WorkFields) => void
}

function StartTimerView({ draft, setDraft }: DraftProps) {
  const { t } = useI18n()
  const { startTimer, busy } = useTimerActions(() => setDraft(EMPTY))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    startTimer({ ...draft, tagIds: [] })
  }

  return (
    <form className="timer-main timer-session" onSubmit={submit}>
      <div className="timer-work">
        <input
          className="input desc-input"
          placeholder={t('timer.placeholder')}
          aria-label={t('timer.placeholder')}
          value={draft.description}
          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
        />
        <AssignedProjectPicker value={draft} onChange={(p) => setDraft({ ...draft, ...p })} />
      </div>
      <div className="timer-controls">
        <span className="timer-clock faint">0:00:00</span>
        <button className="btn btn-primary btn-lg" disabled={busy}>
          <Icon name="play" size={16} filled />
          {t('timer.start')}
        </button>
      </div>
    </form>
  )
}

function defaultTimes(): TimeFields {
  const now = new Date()
  return {
    date: format(now, 'yyyy-MM-dd'),
    startTime: '',
    endTime: '',
    duration: '',
  }
}

/**
 * "For" picker: whose entries the manual form creates, one or several members. Only for users who
 * may edit others' entries.
 */
function MemberPicker({
  value,
  onChange,
  initiallyOpen,
  onClose,
}: {
  value: string[]
  onChange: (logins: string[]) => void
  initiallyOpen?: boolean
  onClose?: () => void
}) {
  const { t } = useI18n()
  const { user } = useSessionData()
  const members = useMembers().data ?? []
  const all = [
    user.login,
    ...members
      .map((m) => m.login)
      .filter((l) => l !== user.login)
      .sort((a, b) => a.localeCompare(b)),
  ]
  const allSelected = all.every((l) => value.includes(l))
  const nameOf = (login: string) => (login === user.login ? t('manual.me', { login }) : login)
  const summary =
    value.length === 0
      ? t('manual.nobody')
      : value.length === 1
        ? nameOf(value[0]!)
        : allSelected
          ? t('manual.allMembers')
          : t('manual.membersCount', { count: value.length })
  // Keep the list order (the user first) whatever order members were checked in.
  const toggle = (login: string) =>
    onChange(
      value.includes(login)
        ? value.filter((l) => l !== login)
        : all.filter((l) => l === login || value.includes(l)),
    )

  return (
    <div className="row small member-picker">
      <span>{t('manual.for')}</span>
      <Popover
        label={t('manual.for')}
        hasValue
        initiallyOpen={initiallyOpen}
        onClose={onClose}
        button={<span>{summary}</span>}
      >
        {() => (
          <div
            className="picker-list"
            role="listbox"
            aria-multiselectable="true"
            style={{ marginTop: 0 }}
          >
            <label className="picker-option">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={() => onChange(allSelected ? [] : all)}
              />
              <strong>{t('manual.selectAll')}</strong>
            </label>
            {all.map((l) => (
              <label key={l} className="picker-option">
                <input type="checkbox" checked={value.includes(l)} onChange={() => toggle(l)} />
                <span>{nameOf(l)}</span>
              </label>
            ))}
          </div>
        )}
      </Popover>
    </div>
  )
}

/**
 * Manual entry form. With a running timer it shows that timer, ending when the form opened,
 * and saving stops the timer with the edited values. `timer` is null unless the entry is for the
 * user alone, so entries for other or several members never touch the user's own timer.
 */
function ManualEntryView({
  draft: fields,
  setDraft: setFields,
  timer,
  forLogins,
  setForLogins,
  pickerOpen,
  onPickerClose,
}: DraftProps & {
  timer: RunningTimer | null
  forLogins: string[]
  setForLogins: (logins: string[]) => void
  /** The member picker was in use when this form replaced the previous one. */
  pickerOpen: boolean
  onPickerClose: () => void
}) {
  const { t, timeFormat } = useI18n()
  const toast = useToast()
  const onError = useErrorToast()
  const { adapter, user } = useSessionData()
  const access = useAccess()
  const single = forLogins.length === 1 ? forLogins[0]! : null
  const forOther = single !== null && single !== user.login
  const many = forLogins.length > 1
  const save = useSaveEntry()
  const saveMany = useSaveEntries()
  const update = useUpdateTimer(timer?.id)
  const description = useTimerDescription(timer)
  const { stopTimerAt, busy } = useTimerActions()
  // The running timer's span as of opening the form; the end stays fixed while editing.
  const [span] = useState(() => timer && { start: new Date(timer.start), end: new Date() })
  const times = useEntryTimes(
    () => span ? timeFieldsFrom(span.start, span.end, timeFormat) : defaultTimes(),
    span ?? undefined,
    timer !== null,
  )
  const [finishing, setFinishing] = useState(false)
  const saving = save.isPending || saveMany.isPending || finishing || (timer !== null && busy)

  const finishTimer = async (start: Date, end: Date) => {
    setFinishing(true)
    try {
      // Apply the edits first so the stop writes them; null means the timer is gone.
      const updated = await update.mutateAsync({
        projectId: fields.projectId,
        start: start.toISOString(),
      })
      if (!updated) {
        toast.info(t('timer.alreadyStopped'))
        return
      }
      stopTimerAt(end)
    } catch (e) {
      onError(e)
    } finally {
      setFinishing(false)
    }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (saving) return
    const r = times.confirm()
    if (!r) return
    if (timer) {
      void finishTimer(r.start, r.end)
      return
    }
    if (single === null && !many) return
    const now = new Date().toISOString()
    const entryFor = (login: string): TimeEntry => ({
      id: newId(),
      login,
      start: r.start.toISOString(),
      end: r.end.toISOString(),
      ...fields,
      description: fields.description.trim(),
      tagIds: [],
      createdAt: now,
      updatedAt: now,
    })
    // Inputs are only cleared once the entries are safely stored.
    const onSuccess = () => {
      toast.info(
        many
          ? t('manual.addedForMany', { count: forLogins.length })
          : forOther
            ? t('manual.addedFor', { login: single })
            : t('manual.added'),
      )
      // Skip the no-op: React would keep it queued and could later replay it over the
      // draft filled from the running timer when switching back to the user's own entry.
      if (fields !== EMPTY) setFields(EMPTY)
      times.reset({ ...defaultTimes(), date: times.fields.date })
    }
    if (many) saveMany.mutate(forLogins.map(entryFor), { onSuccess, onError })
    else save.mutate({ entry: entryFor(single!) }, { onSuccess, onError })
  }

  return (
    <form className="stack" onSubmit={submit} aria-busy={saving}>
      <div className="timer-main">
        {timer ? <div className="row wrap study-description">
          <input {...description.input} className="input desc-input" placeholder={t('timer.placeholder')}
            aria-label={t('timer.placeholder')} disabled={timer.id === 'pending' || adapter.readOnly} />
          <DescriptionStatus saving={description.saving} error={description.error} />
        </div> : <input className="input desc-input" placeholder={t('timer.placeholder')}
          aria-label={t('timer.placeholder')} value={fields.description}
          onChange={(e) => setFields({ ...fields, description: e.target.value })} />}
        <div className="timer-meta">
          <AssignedProjectPicker logins={forLogins} value={fields} onChange={(p) => setFields({ ...fields, ...p })} />
        </div>
      </div>
      <TimeInputs form={times} disabled={saving} />
      <div className="manual-actions">
        {!adapter.readOnly && access.can('editOthersEntries') && (
          <MemberPicker
            value={forLogins}
            onChange={setForLogins}
            initiallyOpen={pickerOpen}
            onClose={onPickerClose}
          />
        )}
        {timer ? (
          <>
            <span className="small muted">{t('manual.runningHint')}</span>
            <button
              className="btn btn-danger"
              disabled={finishing || busy || timer.id === 'pending'}
            >
              <Icon name="stop" size={16} filled />
              {t('manual.stopAndSave')}
            </button>
          </>
        ) : (
          <button
            className="btn btn-primary"
            disabled={save.isPending || saveMany.isPending || forLogins.length === 0}
          >
            <Icon name="plus" size={16} />
            {many
              ? t('manual.addForMany', { count: forLogins.length })
              : forOther
                ? t('manual.addFor', { login: single })
                : t('manual.add')}
          </button>
        )}
      </div>
    </form>
  )
}

function workFieldsOf(timer: RunningTimer): WorkFields {
  return {
    description: timer.description,
    projectId: timer.projectId,
  }
}

/** The fields of `next` that differ from `base`, or null if none do. */
function changedFields(base: WorkFields, next: WorkFields): Partial<WorkFields> | null {
  const keys = (Object.keys(next) as (keyof WorkFields)[]).filter(
    (k) => base[k] !== next[k],
  )
  return keys.length ? Object.fromEntries(keys.map((k) => [k, next[k]])) : null
}

export function TimerBar() {
  const { t } = useI18n()
  const { user } = useSessionData()
  const { timer: ownTimer, busy } = useTimerActions()
  const ownDescription = useTimerDescription(ownTimer)
  const onError = useErrorToast()
  const update = useUpdateTimer(ownTimer?.id)
  const [mode, setMode] = usePref('entryMode')
  const [draft, setDraft] = useState<WorkFields>(EMPTY)
  // The running timer the manual form was filled from, and its values at that point.
  const [seed, setSeed] = useState<{ id: string; fields: WorkFields } | null>(null)
  // Whose entries the manual form creates; kept across saves, reset when leaving manual mode.
  const [forLogins, setForLogins] = useState<string[]>([user.login])
  // Entries for other or several members ignore the user's own running timer.
  const forSelfOnly = forLogins.length === 1 && forLogins[0] === user.login
  const timer = mode === 'manual' && !forSelfOnly ? null : ownTimer
  // Choosing members can swap the form (own timer ↔ others' entry); keep the picker open then.
  const [pickerOpen, setPickerOpen] = useState(false)
  const chooseFor = (logins: string[]) => {
    const self = logins.length === 1 && logins[0] === user.login
    setPickerOpen(ownTimer !== null && self !== forSelfOnly)
    setForLogins(logins)
  }

  if (mode === 'manual' && timer) {
    const remote = workFieldsOf(timer)
    if (seed?.id !== timer.id) {
      setSeed({ id: timer.id, fields: remote })
      setDraft(remote)
    } else if (changedFields(seed.fields, remote)) {
      // Follow changes from elsewhere (e.g. a description saved on blur) unless edited here.
      setSeed({ id: timer.id, fields: remote })
      const keep = changedFields(seed.fields, draft) ?? {}
      setDraft({ ...remote, ...keep })
    }
  } else if (mode === 'manual' && seed && !timer) {
    // Stopped here or elsewhere: its values belong to the saved entry now.
    setSeed(null)
    setDraft(EMPTY)
  }

  const switchTo = (next: 'timer' | 'manual') => {
    if (next === mode) return
    if (next === 'timer' && timer && seed?.id === timer.id) {
      ownDescription.savePendingEdit()
      if (draft.projectId !== timer.projectId && timer.id !== 'pending') update.mutate({ projectId: draft.projectId }, { onError })
      setDraft(EMPTY)
    }
    setSeed(null)
    setForLogins([user.login])
    setPickerOpen(false)
    setMode(next)
  }

  return (
    <section className="card timer-bar" data-tour="timer" data-running={ownTimer ? true : undefined}>
      <div className="row timer-modes">
        <div className="segmented" role="group">
          <button type="button" aria-pressed={mode === 'timer'} onClick={() => switchTo('timer')}>
            {t('timer.modeTimer')}
          </button>
          <button type="button" aria-pressed={mode === 'manual'} onClick={() => switchTo('manual')}>
            {t('timer.modeManual')}
          </button>
        </div>
        {busy && <span className="small muted" role="status">{t('study.timerSaving')}</span>}
      </div>
      {mode === 'manual' ? (
        <ManualEntryView
          key={timer?.id ?? 'none'}
          draft={draft}
          setDraft={setDraft}
          timer={timer}
          forLogins={forLogins}
          setForLogins={chooseFor}
          pickerOpen={pickerOpen}
          onPickerClose={() => setPickerOpen(false)}
        />
      ) : timer ? (
        <RunningTimerView key={timer.id} timer={timer} />
      ) : (
        <StartTimerView draft={draft} setDraft={setDraft} />
      )}
    </section>
  )
}
