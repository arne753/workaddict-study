import { useState } from 'react'
import { CopyText } from '../../components/CopyText'
import { Modal } from '../../components/Modal'
import { githubAppEnabled } from '../../config/github'
import { useI18n } from '../../i18n'
import { parseRepo } from '../../storage'
import { useSessionData } from '../auth/AuthContext'
import { useAccess } from '../data/hooks'
import { githubLinks, inviteLink } from './githubLinks'
import { inviteMessage } from './messages'

export function TeamHelper() {
  const { t } = useI18n()
  const { session, adapter } = useSessionData()
  const access = useAccess()
  const [open, setOpen] = useState(false)
  const parsed = session.mode === 'github' ? parseRepo(session.repo) : null
  if (
    session.mode !== 'github' ||
    adapter.readOnly ||
    !access.owner ||
    !session.ownerType ||
    !parsed
  )
    return null
  const { owner: org, repo } = parsed
  const kind = session.ownerType === 'Organization' ? undefined : 'user'
  const link = inviteLink(org, repo, { kind })

  return (
    <>
      <button className="btn" onClick={() => setOpen(true)}>
        {t('study.inviteMember')}
      </button>
      {open && (
        <Modal title={t('study.inviteMember')} onClose={() => setOpen(false)}>
          <div className="stack">
            <p>{t('study.inviteMemberHint')}</p>
            <a
              href={kind === 'user' ? githubLinks.repoAccess(org, repo) : githubLinks.people(org)}
              target="_blank"
              rel="noreferrer"
            >
              {t(
                kind === 'user'
                  ? 'onboarding.setup.collaboratorsLink'
                  : 'onboarding.setup.inviteLink',
              )}{' '}
              ↗
            </a>
            <CopyText text={link} label={t('onboarding.setup.copyLink')} visible />
            <CopyText
              text={inviteMessage(t, {
                link,
                org,
                repo,
                kind,
                app: githubAppEnabled(),
                approvalRequired: false,
              })}
              label={t('onboarding.setup.copyMessage')}
            />
          </div>
        </Modal>
      )}
    </>
  )
}
