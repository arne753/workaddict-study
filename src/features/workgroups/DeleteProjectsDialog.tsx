import { useId, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/Toasts'
import { formatClock } from '../../domain/time'
import type { Workspace } from '../../domain/types'
import { useI18n } from '../../i18n'
import { isStorageError } from '../../storage/errors'
import type { PersonalPreferences } from '../../storage/types'
import { useSessionData } from '../auth/AuthContext'
import { keys, patchEntries } from '../data/hooks'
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
  const dialogId = useId()
  const submitting = useRef(false)
  const [includeHidden, setIncludeHidden] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState<string>()
  const ids = includeHidden ? [...selection.matching, ...selection.hidden] : selection.matching
  const projects = new Map(workspace.projects.map(({ id, name }) => [id, name]))
  const { data: preview, isFetching, error: previewError } = useQuery({
    queryKey: ['project-deletion-preview', dialogId, revision, ids],
    queryFn: () => adapter.previewProjectDeletion(ids),
    enabled: ids.length > 0,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    networkMode: 'always',
  })
  const allowed = !deleting && !isFetching && !previewError && session.mode === 'demo' && preview?.isolated && !preview.timers.length
  const message = previewError ? errorText(previewError) : error

  async function remove() {
    if (!allowed || !preview || submitting.current) return
    submitting.current = true
    setDeleting(true)
    setError(undefined)
    let deleted: Set<string>
    try {
      deleted = new Set(await adapter.deleteProjects(preview.id))
    } catch (failure) {
      setError(isStorageError(failure, 'conflict') ? t('projectAdmin.deletePreviewChanged') : errorText(failure))
      setRevision((current) => current + 1)
      setDeleting(false)
      submitting.current = false
      return
    }
    const affected = [keys.entries, keys.workspace, keys.personalPreferences]
    await Promise.all(affected.map((queryKey) => client.cancelQueries({ queryKey })))
    patchEntries(client, (entries) => entries.filter(({ projectId }) => !projectId || !deleted.has(projectId)))
    client.setQueriesData<PersonalPreferences>({ queryKey: keys.personalPreferences }, (preferences) => preferences && {
      ...preferences, favoriteProjectIds: preferences.favoriteProjectIds.filter((id) => !deleted.has(id)),
    })
    await Promise.all(affected.map((queryKey) => client.invalidateQueries({ queryKey })))
    toast.info(t('projectAdmin.deleted', { count: deleted.size }))
    onDeleted()
  }

  return (
    <Modal title={t('projectAdmin.action_delete')} onClose={onClose} dismissible={!deleting} wide>
      <div className="stack">
        <p>{t('projectAdmin.deleteExplanation')}</p>
        {session.mode === 'github' && <p className="banner banner-warning" role="note">{t('projectAdmin.deleteBlocked')}</p>}
        <fieldset className="bulk-fieldset" disabled={deleting}>
          <HiddenSelection count={selection.hidden.length} included={includeHidden}
            onChange={(value) => { setIncludeHidden(value); setError(undefined); setRevision((current) => current + 1) }} />
          {selection.hidden.length > 0 && <details className="small bulk-hidden-names">
            <summary>{t('projectAdmin.hiddenNames')}</summary><ul>{selection.hidden.map((id) => <li key={id}>{projects.get(id) ?? id}</li>)}</ul>
          </details>}
          <div className="row wrap bulk-preview-head">
            <h3>{t('projectAdmin.deletePreview')}</h3>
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
          </>}
        </fieldset>
        {(isFetching || deleting) && <p className="small muted" role="status">{t('common.loading')}</p>}
        {message && <p className="form-error" role="alert">{message}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={deleting} onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-danger" disabled={!allowed} onClick={() => void remove()}>{t('projectAdmin.action_delete')}</button>
        </div>
      </div>
    </Modal>
  )
}
