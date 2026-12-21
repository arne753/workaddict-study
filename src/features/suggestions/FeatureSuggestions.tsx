import { memo, useCallback, useId, useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Icon } from '../../components/Icon'
import { TipButton } from '../../components/InfoTip'
import { Modal, useConfirm } from '../../components/Modal'
import { memberName } from '../../domain/displayName'
import {
  rankSuggestions,
  suggestionDescriptionMax,
  suggestionNameMax,
  suggestionReactions,
  type SuggestionReaction,
} from '../../domain/featureSuggestions'
import type { Member } from '../../domain/types'
import { useI18n } from '../../i18n'
import { isStorageError } from '../../storage'
import { useSessionData } from '../auth/AuthContext'
import { keys } from '../data/hooks'
import { useErrorToast } from '../data/useErrorText'
import './featureSuggestions.css'

const emoji: Record<SuggestionReaction, string> = { support: '👍', neutral: '🤷', against: '👎' }

type SuggestionAction =
  | { kind: 'add'; name: string; description: string }
  | { kind: 'vote'; id: string; vote: SuggestionReaction | null }
  | { kind: 'complete' | 'delete'; id: string }

export const FeatureSuggestions = memo(function FeatureSuggestions({ members, owner }: {
  members: Member[]
  owner: boolean
}) {
  const { t } = useI18n()
  const { user, adapter } = useSessionData()
  const client = useQueryClient()
  const confirm = useConfirm()
  const showError = useErrorToast()
  const heading = useId()
  const [formOpen, setFormOpen] = useState(false)
  const closeForm = useCallback(() => setFormOpen(false), [])
  const { data } = useQuery({
    queryKey: keys.featureSuggestions,
    queryFn: () => adapter.getFeatureSuggestions(),
    staleTime: Infinity,
    retry: false,
  })
  const ranked = useMemo(() => rankSuggestions(data ?? []), [data])
  const names = useMemo(() => new Map(members.map((member) => [member.login.toLowerCase(), memberName(member)])), [members])
  const nameOf = (login: string) => names.get(login.toLowerCase()) ?? login
  const login = user.login.toLowerCase()
  const action = useMutation({
    mutationFn: (change: SuggestionAction) => {
      switch (change.kind) {
        case 'add': return adapter.addFeatureSuggestion(change.name, change.description)
        case 'vote': return adapter.setFeatureSuggestionVote(change.id, change.vote)
        default: return adapter.closeFeatureSuggestion(change.id, change.kind)
      }
    },
    onSuccess: async (active, change) => {
      await client.cancelQueries({ queryKey: keys.featureSuggestions })
      client.setQueryData(keys.featureSuggestions, active)
      if (change.kind === 'add') closeForm()
    },
    onError: (error) => {
      showError(error)
      if (isStorageError(error, 'suggestionClosed') || isStorageError(error, 'suggestionLimit')) {
        void client.invalidateQueries({ queryKey: keys.featureSuggestions })
      }
      if (isStorageError(error, 'forbiddenRole')) void client.invalidateQueries({ queryKey: keys.access })
    },
  })

  if (!data) return null
  const hasSuggestions = ranked.length > 0
  const disabled = action.isPending || adapter.readOnly
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (!disabled) action.mutate({
      kind: 'add', name: String(form.get('name') ?? ''), description: String(form.get('description') ?? ''),
    })
  }
  const remove = async (id: string, name: string) => {
    if (await confirm({ message: t('suggestions.confirmDelete', { name }) })) action.mutate({ kind: 'delete', id })
  }

  return (
    <section className="feature-suggestions" aria-labelledby={hasSuggestions ? heading : undefined}>
      <div className="feature-suggestions-head">
        {hasSuggestions && <h2 id={heading}>{t('suggestions.heading')}</h2>}
        <button type="button" className="btn feature-suggest" disabled={adapter.readOnly} aria-disabled={disabled}
          onClick={() => { if (!disabled) setFormOpen(true) }}>
          {t('suggestions.suggest')}
        </button>
      </div>
      {hasSuggestions && <ul className="feature-suggestions-list">
        {ranked.map((item) => {
          const currentVote = Object.hasOwn(item.votes, login) ? item.votes[login] : null
          const voters = { support: [], neutral: [], against: [] } as Record<SuggestionReaction, string[]>
          for (const [voter, vote] of Object.entries(item.votes)) voters[vote].push(voter)
          return (
            <li className="feature-suggestion" key={item.id}>
              <div className="feature-suggestion-copy">
                <h3>{item.name}</h3>
                <p className="feature-suggestion-author muted">{nameOf(item.author)}</p>
                <p className="feature-suggestion-description">{item.description}</p>
              </div>
              <div className="feature-suggestion-actions">
                {suggestionReactions.map((reaction) => <Reaction
                  key={reaction}
                  reaction={reaction}
                  names={voters[reaction].map(nameOf).sort((a, b) => a.localeCompare(b))}
                  pressed={currentVote === reaction}
                  disabled={disabled}
                  onVote={() => action.mutate({ kind: 'vote', id: item.id, vote: currentVote === reaction ? null : reaction })}
                />)}
                {owner && <div className="feature-suggestion-owner">
                  <button type="button" className="btn icon" disabled={disabled}
                    aria-label={t('suggestions.complete', { name: item.name })}
                    title={t('suggestions.complete', { name: item.name })}
                    onClick={() => action.mutate({ kind: 'complete', id: item.id })}>
                    <Icon name="check" />
                  </button>
                  <button type="button" className="btn icon" disabled={disabled}
                    aria-label={t('suggestions.delete', { name: item.name })}
                    title={t('suggestions.delete', { name: item.name })}
                    onClick={() => void remove(item.id, item.name)}>
                    <Icon name="trash" />
                  </button>
                </div>}
              </div>
            </li>
          )
        })}
      </ul>}
      {formOpen && <Modal title={t('suggestions.suggest')} dismissible={!action.isPending} onClose={closeForm}>
        <form className="feature-suggestion-form" onSubmit={submit}>
          <label>
            {t('suggestions.name')}
            <input name="name" required maxLength={suggestionNameMax} readOnly={disabled} />
          </label>
          <label>
            {t('suggestions.description')}
            <textarea name="description" rows={3} required maxLength={suggestionDescriptionMax} readOnly={disabled} />
          </label>
          <div className="modal-actions">
            <button type="button" className="btn" disabled={action.isPending} onClick={closeForm}>{t('common.cancel')}</button>
            <button type="submit" className="btn btn-primary" disabled={disabled}>{t('common.save')}</button>
          </div>
        </form>
      </Modal>}
    </section>
  )
})

function Reaction({ reaction, names, pressed, disabled, onVote }: {
  reaction: SuggestionReaction
  names: string[]
  pressed: boolean
  disabled: boolean
  onVote: () => void
}) {
  const { t } = useI18n()
  const label = t(`suggestions.${reaction}`)
  const tip = names.length ? <ul className="feature-suggestion-names">
    {names.map((name, index) => <li key={index}>{name}</li>)}
  </ul> : t('suggestions.noVotes')
  return (
    <span className="feature-reaction" data-selected={pressed || undefined}>
      <button type="button" className="feature-react" aria-label={label} title={label}
        aria-pressed={pressed} disabled={disabled} onClick={onVote}>
        {emoji[reaction]}
      </button>
      <TipButton className="feature-count" tip={tip}
        aria-label={t('suggestions.voters', { reaction: label, count: names.length })}
        tipOptions={{ touch: 'tap', interactive: true, tipClassName: 'feature-suggestion-voters' }}>
        {names.length}
      </TipButton>
    </span>
  )
}
