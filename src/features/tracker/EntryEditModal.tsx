import { useCallback, useRef, useState, type FormEvent } from 'react'
import { Modal } from '../../components/Modal'
import type { TimeEntry } from '../../domain/types'
import { useI18n } from '../../i18n'
import { useSaveEntry } from '../data/hooks'
import { useToast } from '../../components/Toasts'
import { useErrorText } from '../data/useErrorText'
import {
  AssignedProjectPicker,
  TimeInputs,
  timeFieldsFrom,
  useEntryTimes,
  type WorkFields,
} from './EntryFields'

export function EntryEditModal({
  entry,
  onClose,
}: {
  entry: TimeEntry
  onClose: () => void
}) {
  const { t, timeFormat } = useI18n()
  const toast = useToast()
  const errorText = useErrorText()
  const [fields, setFields] = useState<WorkFields>({
    description: entry.description,
    projectId: entry.projectId,
  })
  const original = { start: new Date(entry.start), end: new Date(entry.end) }
  const times = useEntryTimes(() => timeFieldsFrom(original.start, original.end, timeFormat), original)
  const [saveError, setSaveError] = useState<string | null>(null)
  const saving = useRef(false)
  const save = useSaveEntry()
  const dismiss = useCallback(() => {
    if (!saving.current) onClose()
  }, [onClose])
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (saving.current) return
    setSaveError(null)
    const span = times.confirm()
    if (!span) return
    saving.current = true
    try {
      await save.mutateAsync({
        entry: {
          ...entry,
          ...fields,
          description: fields.description.trim(),
          start: span.start.getTime() === original.start.getTime() ? entry.start : span.start.toISOString(),
          end: span.end.getTime() === original.end.getTime() ? entry.end : span.end.toISOString(),
        },
        previousStart: entry.start,
      })
      toast.info(t('entries.saved'))
      onClose()
    } catch (error) {
      setSaveError(errorText(error))
    } finally {
      saving.current = false
    }
  }

  return (
    <Modal title={t('entries.editTitle')} onClose={dismiss}>
      <form className="stack" onSubmit={submit} aria-busy={save.isPending}>
        <input
          className="input"
          placeholder={t('timer.placeholder')}
          aria-label={t('stats.description')}
          value={fields.description}
          readOnly={save.isPending}
          onChange={(e) => setFields({ ...fields, description: e.target.value })}
        />
        <div className="row wrap">
          <AssignedProjectPicker
            logins={[entry.login]}
            value={fields}
            onChange={(p) => setFields({ ...fields, ...p })}
            disabled={save.isPending}
          />
        </div>
        <TimeInputs form={times} disabled={save.isPending} />
        {saveError && <p className="form-error" role="alert">{saveError}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={dismiss} disabled={save.isPending}>
            {t('common.cancel')}
          </button>
          <button className="btn btn-primary" disabled={save.isPending}>
            {t('common.save')}
          </button>
        </div>
      </form>
    </Modal>
  )
}
