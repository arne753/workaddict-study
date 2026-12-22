import { memo, useCallback, useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Icon, type IconName } from '../../components/Icon'
import { TipButton } from '../../components/InfoTip'
import { Modal, useConfirm } from '../../components/Modal'
import { useToast } from '../../components/Toasts'
import { memberName } from '../../domain/displayName'
import {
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
import { featureSuggestionMutationKey, type FeatureSuggestionsBoard, type SuggestionAction, type useFeatureSuggestions } from './useFeatureSuggestions'
import './featureSuggestions.css'

const reactionIcon: Record<SuggestionReaction, IconName> = { support: 'arrowUp', neutral: 'minus', against: 'arrowDown' }

export const FeatureSuggestions = memo(function FeatureSuggestions({ members, owner, headingId, items, loaded, isError, busy }: {
  members: Member[]
  owner: boolean
  headingId: string
} & Pick<ReturnType<typeof useFeatureSuggestions>, 'items' | 'loaded' | 'isError' | 'busy'>) {
  const { t } = useI18n()
  const { adapter } = useSessionData()
  const client = useQueryClient()
  const confirm = useConfirm()
  const toast = useToast()
  const showError = useErrorToast()
  const [formOpen, setFormOpen] = useState(false)
  const closeForm = useCallback(() => setFormOpen(false), [])
  const names = useMemo(() => new Map(members.map((member) => [member.login.toLowerCase(), memberName(member)])), [members])
  const nameOf = (login: string) => names.get(login.toLowerCase()) ?? login
  const refreshAfterSave = async () => {
    try {
      await client.invalidateQueries({ queryKey: keys.featureSuggestions }, { throwOnError: true })
    } catch {
      toast.error(t('suggestions.savedRefreshFailed'), {
        label: t('common.retry'), run: () => void refreshAfterSave(),
      })
    }
  }
  const action = useMutation({
    mutationKey: featureSuggestionMutationKey,
    mutationFn: (change: SuggestionAction) => {
      switch (change.kind) {
        case 'add': return adapter.addFeatureSuggestion(change.name, change.description)
        case 'vote': return adapter.setFeatureSuggestionVote(change.id, change.vote)
        default: return adapter.closeFeatureSuggestion(change.id, change.kind)
      }
    },
    onSuccess: async (_active, change) => {
      // The write response may predate a different member's already-observed change.
      if (change.kind === 'add') closeForm()
      if (change.kind === 'vote') {
        const query = client.getQueryCache().find<FeatureSuggestionsBoard>({ queryKey: keys.featureSuggestions, exact: true })
        const board = query?.state.data
        if (board?.active.some(({ id }) => id === change.id)) {
          // Keep the single saved vote until the next successful read replaces the board data.
          query?.setState({ data: { ...board, savedVotes: { ...board.savedVotes, [change.id]: change.vote } } })
        }
      }
      await refreshAfterSave()
    },
    onError: (error) => {
      showError(error)
      if (isStorageError(error, 'suggestionClosed') || isStorageError(error, 'suggestionLimit')) {
        void client.invalidateQueries({ queryKey: keys.featureSuggestions })
      }
      if (isStorageError(error, 'forbiddenRole')) void client.invalidateQueries({ queryKey: keys.access })
    },
  })

  if (!loaded) return null
  const hasSuggestions = items.length > 0
  const hasOwnSuggestion = items.some(({ own }) => own)
  const disabled = busy || adapter.readOnly
  const submissionIssue = hasOwnSuggestion ? t('errors.suggestionLimit')
    : isError && action.isSuccess && action.variables?.kind === 'add' ? t('suggestions.savedRefreshFailed') : undefined
  const canSuggest = !disabled && !submissionIssue
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (canSuggest) action.mutate({
      kind: 'add', name: String(form.get('name') ?? ''), description: String(form.get('description') ?? ''),
    })
  }
  const remove = async (id: string, name: string) => {
    if (await confirm({ message: t('suggestions.confirmDelete', { name }) })) action.mutate({ kind: 'delete', id })
  }

  return (
    <section className="feature-suggestions" aria-labelledby={hasSuggestions ? headingId : undefined}>
      <div className="feature-suggestions-head">
        {hasSuggestions && <h2 id={headingId} tabIndex={-1}>{t('suggestions.heading')}</h2>}
        <TipButton className="btn feature-suggest" disabled={adapter.readOnly} aria-disabled={!canSuggest}
          aria-label={t('suggestions.suggest')} tip={submissionIssue ?? t('suggestions.suggest')}
          onClick={() => { if (canSuggest) setFormOpen(true) }}>
          {t('suggestions.suggest')}
        </TipButton>
      </div>
      {hasSuggestions && <ul className="feature-suggestions-list">
        {items.map(({ suggestion: item, vote: currentVote, unanswered }) => {
          const voters = { support: [], neutral: [], against: [] } as Record<SuggestionReaction, string[]>
          for (const [voter, vote] of Object.entries(item.votes)) voters[vote].push(voter)
          return (
            <li className="feature-suggestion" data-unanswered={unanswered || undefined} key={item.id}>
              <div className="feature-suggestion-copy">
                <h3>{item.name}</h3>
                {unanswered && <span className="visually-hidden">{t('suggestions.awaitingVote')}</span>}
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
                  <TipButton className="btn btn-ghost btn-icon" disabled={disabled}
                    tip={t('suggestions.complete', { name: item.name })}
                    onClick={() => action.mutate({ kind: 'complete', id: item.id })}>
                    <Icon name="check" size={15} />
                  </TipButton>
                  <TipButton className="btn btn-ghost btn-icon" disabled={disabled}
                    tip={t('suggestions.delete', { name: item.name })}
                    onClick={() => void remove(item.id, item.name)}>
                    <Icon name="trash" size={15} />
                  </TipButton>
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
          {submissionIssue && <p className="muted small" role="status">{submissionIssue}</p>}
          <div className="modal-actions">
            <button type="button" className="btn" disabled={action.isPending} onClick={closeForm}>{t('common.cancel')}</button>
            <button type="submit" className="btn btn-primary" disabled={!canSuggest}>{t('common.save')}</button>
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
  const voterLabel = t('suggestions.voters', { reaction: label, count: names.length })
  const tip = names.length ? <ul className="feature-suggestion-names">
    {names.map((name, index) => <li key={index}>{name}</li>)}
  </ul> : t('suggestions.noVotes')
  return (
    <div className="feature-reaction" data-reaction={reaction} data-selected={pressed || undefined}>
      <TipButton className="feature-react" tip={label}
        aria-pressed={pressed} disabled={disabled} onClick={onVote}>
        <Icon name={reactionIcon[reaction]} size={14} />
      </TipButton>
      <TipButton className="feature-count" tip={tip}
        aria-label={voterLabel}
        tipOptions={{ touch: 'tap', regionLabel: voterLabel, tipClassName: 'feature-suggestion-voters' }}>
        {names.length}
      </TipButton>
    </div>
  )
}
