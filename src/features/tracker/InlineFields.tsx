import { useCallback, useId, useRef, useState, type ReactNode } from 'react'
import { ProjectPicker } from '../../components/Pickers'
import type { Project } from '../../domain/types'
import { timeInputAttrs, useTimeFormat } from '../../timeFormat'
import { TipButton } from '../../components/InfoTip'

interface InlineEditProps {
  /** Shown in display mode. */
  display: ReactNode
  /** Initial value of the input. */
  initial: string
  /** Accessible name, e.g. "Edit start time". */
  label: string
  editable: boolean
  editing: boolean
  onStart: () => void
  /** Leaves edit mode (after saving, cancelling, or an unchanged value). */
  onDone: () => void
  onFailed?: () => void
  /** Saves the value; resolves to an error message to stay in edit mode, or null when saved. */
  onCommit: (value: string) => Promise<string | null>
  className?: string
  type?: 'text' | 'time' | 'date'
  inputMode?: 'text' | 'decimal'
  placeholder?: string
  savingLabel?: string
}

/**
 * Click-to-edit field: a button showing the value, turning into an input on click.
 * Enter or leaving the field saves, Escape cancels, an unchanged value is not saved.
 */
export function InlineEdit(p: InlineEditProps) {
  if (!p.editable) return <span className={p.className}>{p.display}</span>
  if (p.editing) return <InlineEditor {...p} />
  return (
    <TipButton
      type="button"
      className={`inline-edit ${p.className ?? ''}`}
      tip={p.label}
      onClick={p.onStart}
    >
      {p.display}
    </TipButton>
  )
}

function InlineEditor(p: InlineEditProps) {
  const [value, setValue] = useState(p.initial)
  const [error, setError] = useState<string | null>(null)
  const errorId = useId()
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const cancelled = useRef(false)
  const timeFormat = useTimeFormat()
  const focus = useCallback((input: HTMLInputElement | null) => {
    input?.focus()
    if (input?.type === 'text') input.select()
  }, [])

  const commit = async () => {
    if (busyRef.current || cancelled.current) return
    if (value === p.initial) {
      cancelled.current = true
      return p.onDone()
    }
    busyRef.current = true
    setBusy(true)
    const err = await p.onCommit(value)
    busyRef.current = false
    setBusy(false)
    if (err) {
      setError(err)
      p.onFailed?.()
    } else {
      cancelled.current = true
      p.onDone()
    }
  }

  return (
    <span className={`inline-edit-wrap ${p.className ?? ''}`}>
      <input
        ref={focus}
        className="input inline-input"
        {...(p.type === 'time'
          ? timeInputAttrs(timeFormat)
          : p.type === 'date'
            ? { type: 'date' }
            : { type: 'text', inputMode: p.inputMode, placeholder: p.placeholder })}
        aria-label={p.label}
        aria-invalid={error !== null}
        aria-describedby={error ? errorId : undefined}
        aria-busy={busy}
        value={value}
        readOnly={busy}
        onChange={(e) => {
          setValue(e.target.value)
          setError(null)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || busyRef.current) return
          if (e.key === 'Enter') {
            e.preventDefault()
            void commit()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            cancelled.current = true
            p.onDone()
          }
        }}
        onBlur={() => void commit()}
      />
      {busy && p.savingLabel && <span className="small muted" role="status">{p.savingLabel}</span>}
      {error && (
        <span className="form-error inline-error" id={errorId} role="alert">
          {error}
        </span>
      )}
    </span>
  )
}
/** Project picker that saves on selection. */
export function InlineProject({
  projects,
  selectedProject,
  value,
  onSave,
  disabled,
}: {
  projects: Project[]
  selectedProject?: Project
  value: string | null
  onSave: (projectId: string | null) => void
  disabled?: boolean
}) {
  return (
    <ProjectPicker
      projects={projects}
      selectedProject={selectedProject}
      value={value}
      disabled={disabled}
      onChange={(id) => id !== value && onSave(id)}
    />
  )
}
