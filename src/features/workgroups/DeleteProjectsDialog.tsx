import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/Toasts'
import { formatClock } from '../../domain/time'
import type { TimeEntry, Workspace } from '../../domain/types'
import { useI18n } from '../../i18n'
import type { ProjectDeletionPreview } from '../../storage'
import { useSessionData } from '../auth/AuthContext'
import { keys } from '../data/hooks'
import { useErrorText } from '../data/useErrorText'
import { HiddenSelection } from './BulkProjectDialogs'
import type { BatchSelection } from './ProjectAdminTable'

export function DeleteProjectsDialog({ selection, workspace, onClose, onDeleted }: {
  selection: BatchSelection; workspace: Workspace; onClose: () => void; onDeleted: () => void
}) {
  const { t, dateTime } = useI18n()
  const { adapter, session } = useSessionData()
  const client = useQueryClient()
  const toast = useToast()
  const errorText = useErrorText()
  const [includeHidden, setIncludeHidden] = useState(false)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<ProjectDeletionPreview>()
  const [error, setError] = useState<string>()
  const [confirmation, setConfirmation] = useState('')
  const ids = includeHidden ? [...selection.matching, ...selection.hidden] : selection.matching
  const projects = new Map(workspace.projects.map(({ id, name }) => [id, name]))
  const allowed = preview?.isolated && session.mode === 'demo'

  function clearPreview() { setPreview(undefined); setConfirmation(''); setError(undefined) }
  async function load() {
    setBusy(true)
    clearPreview()
    try { setPreview(await adapter.previewProjectDeletion(ids)) }
    catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }
  async function remove() {
    if (!allowed || !preview || preview.timers.length || confirmation !== 'DELETE') return
    setBusy(true)
    clearPreview()
    try {
      const deleted = new Set(await adapter.deleteProjects(preview.id, confirmation))
      const favorites = ['project-favorites']
      await Promise.all([keys.entries, keys.workspace, favorites].map((queryKey) => client.cancelQueries({ queryKey })))
      client.setQueriesData<TimeEntry[]>({ queryKey: keys.entries }, (entries) => entries?.filter(({ projectId }) => !projectId || !deleted.has(projectId)))
      client.setQueriesData<string[]>({ queryKey: favorites }, (projects) => projects?.filter((id) => !deleted.has(id)))
      await Promise.all([keys.entries, keys.workspace, favorites].map((queryKey) => client.invalidateQueries({ queryKey })))
      toast.info(t('projectAdmin.deleted', { count: deleted.size }))
      onDeleted()
    } catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }

  return (
    <Modal title={t('projectAdmin.action_delete')} onClose={onClose} dismissible={!busy} wide>
      <form className="stack" onSubmit={(event) => { event.preventDefault(); if (!busy) void remove() }}>
        <p>{t('projectAdmin.deleteExplanation')}</p>
        {session.mode === 'github' && <p className="banner banner-warning" role="note">{t('projectAdmin.deleteBlocked')}</p>}
        <fieldset className="bulk-fieldset" disabled={busy}>
          <HiddenSelection count={selection.hidden.length} included={includeHidden}
            onChange={(value) => { setIncludeHidden(value); clearPreview() }} />
          {selection.hidden.length > 0 && <details className="small bulk-hidden-names">
            <summary>{t('projectAdmin.hiddenNames')}</summary><ul>{selection.hidden.map((id) => <li key={id}>{projects.get(id) ?? id}</li>)}</ul>
          </details>}
          <div className="row wrap bulk-preview-head">
            <h3>{t('projectAdmin.deletePreview')}</h3>
            <button type="button" className="btn btn-sm" disabled={!ids.length} onClick={() => void load()}>{t(preview ? 'projectAdmin.reloadPreview' : 'projectAdmin.loadPreview')}</button>
          </div>
          <ul className="bulk-delete-names" aria-label={t('projectAdmin.selected', { count: ids.length })}>
            {(preview?.projects ?? ids.map((id) => ({ id, name: projects.get(id) ?? id }))).map(({ id, name }) => <li key={id} className="chip">{name}</li>)}
          </ul>
          {preview && <>
            <dl className="bulk-delete-totals">
              <div><dt>{t('projectAdmin.projectsAffected')}</dt><dd>{preview.projects.length}</dd></div>
              <div><dt>{t('projectAdmin.entriesAffected')}</dt><dd>{preview.entryCount}</dd></div>
              <div><dt>{t('projectAdmin.membersAffected')}</dt><dd>{preview.memberCount}</dd></div>
              <div><dt>{t('projectAdmin.durationRemoved')}</dt><dd>{formatClock(preview.durationMs).padStart(8, '0')}</dd></div>
            </dl>
            {preview.entryCount !== preview.sessionCount && <p className="small muted">{t('projectAdmin.uniqueSessions', { count: preview.sessionCount })}</p>}
            <p className="small muted">{t('projectAdmin.affectedDates')}: {preview.dateRange
              ? `${dateTime(preview.dateRange.first)} – ${dateTime(preview.dateRange.last)}` : t('common.none')}</p>
            {preview.timers.length ? <div className="banner banner-warning" role="alert">
              <strong>{t('projectAdmin.stopFirst')}</strong>
              <ul>{preview.timers.map(({ login, projectId, start }) => <li key={login}>
                {login} · {projects.get(projectId ?? '')} · {dateTime(start)}
              </li>)}</ul>
            </div> : <p className="small muted">{t('projectAdmin.noTimers')}</p>}
            <label className="field"><span>{t('projectAdmin.typeDelete')}</span>
              <input className="input" value={confirmation} autoComplete="off" spellCheck={false} disabled={!allowed || preview.timers.length > 0}
                onChange={(event) => setConfirmation(event.target.value)} />
            </label>
          </>}
        </fieldset>
        {busy && <p className="small muted" role="status">{t('common.loading')}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
          {preview && <button type="submit" className="btn btn-danger" disabled={busy || !allowed || preview.timers.length > 0 || confirmation !== 'DELETE'}>{t('projectAdmin.action_delete')}</button>}
        </div>
      </form>
    </Modal>
  )
}
