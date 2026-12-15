import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { memberName, normalizeDisplayName } from '../../domain/displayName'
import type { Member } from '../../domain/types'
import { StorageError } from '../../storage'
import type { TeamRoles } from '../../storage/types'
import { useSessionData } from '../auth/AuthContext'
import { keys } from '../data/hooks'
import { useErrorText } from '../data/useErrorText'

export function DisplayNameEditor({ member, manage = false, onSaved }: {
  member: Member; manage?: boolean; onSaved?: () => void
}) {
  const { adapter } = useSessionData()
  const cache = useQueryClient()
  const errorText = useErrorText()
  const field = useId()
  const [draft, setDraft] = useState<string>()
  const value = draft ?? memberName(member)
  const normalized = normalizeDisplayName(value)
  const save = useMutation({
    mutationFn: (name: string | null) => adapter.setDisplayName(name, manage ? member.login : undefined),
    onSuccess: async (name) => {
      await Promise.all([cache.cancelQueries({ queryKey: keys.members }), cache.cancelQueries({ queryKey: keys.roles })])
      const update = <T extends Member>(item: T): T => item.login === member.login ? { ...item, displayName: name ?? undefined } : item
      cache.setQueryData<Member[]>(keys.members, (items) => items?.map(update))
      cache.setQueryData<TeamRoles>(keys.roles, (team) => team && { ...team, members: team.members.map(update) })
      setDraft(undefined)
      onSaved?.()
    },
  })
  return <form className="stack" onSubmit={(event) => {
    event.preventDefault()
    if (normalized && normalized !== memberName(member) && !save.isPending) save.mutate(normalized)
  }}>
    <label className="field" htmlFor={field}>Display name
      <input id={field} className="input" value={value} maxLength={120} disabled={save.isPending}
        onChange={(event) => { setDraft(event.target.value); save.reset() }} />
    </label>
    <small className="muted">GitHub username: @{member.login}</small>
    {draft !== undefined && !normalized && <small>Use 1–40 letters, numbers, spaces or simple punctuation.</small>}
    {save.error && <p className="form-error" role="alert">{save.error instanceof StorageError && save.error.kind === 'invalid'
      ? save.error.message : errorText(save.error)}</p>}
    <div className="row wrap">
      <button className="btn btn-primary" disabled={save.isPending || !normalized || normalized === memberName(member)}>
        {save.isPending ? 'Saving…' : 'Save display name'}
      </button>
      <button type="button" className="btn" disabled={save.isPending || (!member.displayName && draft === undefined)} onClick={() => {
        if (member.displayName) save.mutate(null)
        else setDraft(undefined)
      }}>Reset to GitHub username</button>
      {save.isSuccess && <small className="muted" role="status">Saved</small>}
    </div>
  </form>
}
