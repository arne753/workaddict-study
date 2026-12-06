import { dateKey, format, isToday, isYesterday, startOfDay } from '../../domain/zoned'
import { memo, useCallback, useMemo, useState } from 'react'
import { MemberLabel, ProjectChip } from '../../components/bits'
import { Icon } from '../../components/Icon'
import { useConfirm } from '../../components/Modal'
import { useToast } from '../../components/Toasts'
import {
  applyInlineTime,
  durationMs,
  formatHM,
  moveToDate,
  type InlineTimeField,
} from '../../domain/time'
import type { TimeEntry } from '../../domain/types'
import { availableProjects, isProjectAllowed } from '../../domain/study'
import { useI18n } from '../../i18n'
import { useSessionData } from '../auth/AuthContext'
import { useAccess, useDeleteEntry, useLookups, useSaveEntry } from '../data/hooks'
import { useErrorText, useErrorToast } from '../data/useErrorText'
import { EntryEditModal } from './EntryEditModal'
import { InlineEdit, InlineProject } from './InlineFields'
import { useTimerActions } from './useTimerActions'
import { TipButton } from '../../components/InfoTip'

interface DayGroup {
  day: Date
  entries: TimeEntry[]
  totalMs: number
}

export function groupByDay(entries: TimeEntry[]): DayGroup[] {
  const groups = new Map<number, DayGroup>()
  for (const e of entries) {
    const day = startOfDay(new Date(e.start))
    const g = groups.get(day.getTime()) ?? { day, entries: [], totalMs: 0 }
    g.entries.push(e)
    g.totalMs += durationMs(e.start, e.end)
    groups.set(day.getTime(), g)
  }
  return [...groups.values()]
    .sort((a, b) => b.day.getTime() - a.day.getTime())
    .map((g) => ({ ...g, entries: g.entries.sort((a, b) => b.start.localeCompare(a.start)) }))
}

type InlineField = 'description' | 'date' | InlineTimeField

const EntryRow = memo(function EntryRow({
  entry: source,
  showMember,
  onEdit,
  lookups,
  editable,
  startTimer,
  busy,
}: {
  entry: TimeEntry
  showMember: boolean
  onEdit: (e: TimeEntry) => void
  lookups: ReturnType<typeof useLookups>
  editable: boolean
  startTimer: ReturnType<typeof useTimerActions>['startTimer']
  busy: boolean
}) {
  const { t, time, locale } = useI18n()
  const { user, adapter } = useSessionData()
  const { project, member, workspace } = lookups
  const confirm = useConfirm()
  const toast = useToast()
  const onError = useErrorToast()
  const errorText = useErrorText()
  const del = useDeleteEntry({ onSuccess: () => toast.info(t('entries.deleted')), onError })
  const save = useSaveEntry()
  const [inline, setInline] = useState<{ field: InlineField; next?: InlineField } | null>(null)
  const [lastSave, setLastSave] = useState<{ source: TimeEntry; saved: TimeEntry } | null>(null)
  const entry = lastSave?.source === source ? lastSave.saved : source
  const displayed = save.isPending && save.variables ? save.variables.entry : entry
  const canContinue = !workspace || isProjectAllowed(workspace, user.login, entry.projectId)
  const projects = useMemo(() => workspace ? availableProjects(workspace, [entry.login]) : [], [workspace, entry.login])

  /** Saves a change; resolves to an error message for the field, or null on success. */
  const saveFields = async (patch: Partial<TimeEntry>): Promise<string | null> => {
    if (Object.keys(patch).every((key) => entry[key as keyof TimeEntry] === patch[key as keyof TimeEntry])) return null
    try {
      const saved = await save.mutateAsync({ entry: { ...entry, ...patch }, previousStart: entry.start })
      setLastSave({ source, saved })
      return null
    } catch (e) {
      onError(e)
      return errorText(e)
    }
  }

  const saveTime = (field: InlineTimeField) => (value: string) => {
    const r = applyInlineTime(new Date(entry.start), new Date(entry.end), field, value)
    if (!r.ok) return Promise.resolve(t(`manual.errors.${r.error}`))
    const start = r.start.getTime() === Date.parse(entry.start) ? entry.start : r.start.toISOString()
    const end = r.end.getTime() === Date.parse(entry.end) ? entry.end : r.end.toISOString()
    return start === entry.start && end === entry.end ? Promise.resolve(null) : saveFields({ start, end })
  }

  const saveDate = (value: string) => {
    const r = moveToDate(new Date(entry.start), new Date(entry.end), value)
    if (!r.ok) return Promise.resolve(t(`manual.errors.${r.error}`))
    return saveFields({ start: r.start.toISOString(), end: r.end.toISOString() })
  }

  const field = (name: InlineField) => ({
    editable,
    editing: inline?.field === name,
    onStart: () => setInline((current) => current ? { ...current, next: name } : { field: name }),
    onDone: () => setInline((current) => current?.next ? { field: current.next } : null),
    onFailed: () => setInline({ field: name }),
  })

  return (
    <div className="entry" aria-busy={save.isPending}>
      <InlineEdit
        {...field('description')}
        className={`entry-desc${entry.description ? '' : ' empty'}`}
        display={displayed.description || t('common.noDescription')}
        initial={entry.description}
        label={t('entries.editDescription')}
        placeholder={t('timer.placeholder')}
        savingLabel={t('study.descriptionSaving')}
        onCommit={(v) => saveFields({ description: v.trim() })}
      />
      <div className="entry-side">
        <InlineEdit
          {...field('date')}
          type="date"
          className="entry-date"
          display={format(new Date(displayed.start), 'd MMM', { locale })}
          initial={dateKey(entry.start)}
          label={t('entries.editDate')}
          onCommit={saveDate}
        />
        <span className="entry-time">
          <InlineEdit
            {...field('start')}
            type="time"
            display={time(displayed.start)}
            initial={time(entry.start)}
            label={t('entries.editStart')}
            onCommit={saveTime('start')}
          />
          {' – '}
          <InlineEdit
            {...field('end')}
            type="time"
            display={time(displayed.end)}
            initial={time(entry.end)}
            label={t('entries.editEnd')}
            onCommit={saveTime('end')}
          />
        </span>
        <InlineEdit
          {...field('duration')}
          className="entry-duration"
          display={formatHM(durationMs(displayed.start, displayed.end))}
          initial={formatHM(durationMs(entry.start, entry.end))}
          label={t('entries.editDuration')}
          onCommit={saveTime('duration')}
        />
        <div className="entry-actions">
          <TipButton
            className="btn btn-icon"
            tip={t(canContinue ? 'entries.continue' : 'errors.projectNotAssigned')}
            disabled={busy || adapter.readOnly || !canContinue}
            onClick={() =>
              startTimer({
                description: entry.description,
                projectId: entry.projectId,
                tagIds: [],
              })
            }
          >
            <Icon name="play" size={16} />
          </TipButton>
          {editable && (
            <>
              <TipButton
                className="btn btn-icon"
                tip={t('common.edit')}
                disabled={inline !== null || save.isPending}
                onClick={() => onEdit(entry)}
              >
                <Icon name="edit" size={16} />
              </TipButton>
              <TipButton
                className="btn btn-icon"
                tip={t('common.delete')}
                disabled={inline !== null || save.isPending}
                onClick={async () => {
                  if (await confirm({ message: t('entries.deleteConfirm') })) {
                    del.mutate(entry)
                  }
                }}
              >
                <Icon name="trash" size={16} />
              </TipButton>
            </>
          )}
        </div>
      </div>
      <div className="entry-meta">
        {editable ? (
          <InlineProject
            projects={projects}
            selectedProject={project(displayed.projectId)}
            value={displayed.projectId}
            disabled={inline !== null || save.isPending}
            onSave={(projectId) => void saveFields({ projectId })}
          />
        ) : (
          <ProjectChip project={project(entry.projectId)} />
        )}
        {showMember && <MemberLabel member={member(entry.login)} />}
        {entry.addedBy && entry.addedBy !== entry.login && (
          <span className="small muted">{t('entries.addedBy', { login: entry.addedBy })}</span>
        )}
      </div>
    </div>
  )
})

export function EntryList({ entries, showMember }: { entries: TimeEntry[]; showMember: boolean }) {
  const { t, locale } = useI18n()
  const { adapter, user } = useSessionData()
  const canEditOthers = useAccess().can('editOthersEntries')
  const lookups = useLookups()
  const { startTimer, busy } = useTimerActions()
  const [editingEntry, setEditingEntry] = useState<TimeEntry | null>(null)
  const closeEditor = useCallback(() => setEditingEntry(null), [])
  const groups = useMemo(() => groupByDay(entries), [entries])

  const dayLabel = (d: Date) =>
    isToday(d)
      ? t('entries.today')
      : isYesterday(d)
        ? t('entries.yesterday')
        : format(d, 'EEEE, PP', { locale })

  return (
    <>
      {groups.map((g, i) => (
        <section
          key={g.day.getTime()}
          className="card day-group"
          data-tour={i === 0 ? 'entries' : undefined}
        >
          <div className="day-head">
            <span>{dayLabel(g.day)}</span>
            <span className="num">
              {t('entries.total')}: {formatHM(g.totalMs)}
            </span>
          </div>
          {g.entries.map((e) => (
            <EntryRow
              key={e.id}
              entry={e}
              showMember={showMember}
              onEdit={setEditingEntry}
              lookups={lookups}
              editable={!adapter.readOnly && (e.login === user.login || canEditOthers)}
              startTimer={startTimer}
              busy={busy}
            />
          ))}
        </section>
      ))}
      {editingEntry && (
        <EntryEditModal
          key={editingEntry.id}
          entry={editingEntry}
          onClose={closeEditor}
        />
      )}
    </>
  )
}
