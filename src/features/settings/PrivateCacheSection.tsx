import { useState } from 'react'
import { useI18n } from '../../i18n'
import { purgePrivateStudyCache } from '../profiles/privateStudyCache'

export function PrivateCacheSection() {
  const { t } = useI18n()
  const [status, setStatus] = useState<'idle' | 'pending' | 'done' | 'failed'>('idle')
  const clear = async () => {
    setStatus('pending')
    setStatus(await purgePrivateStudyCache() ? 'done' : 'failed')
  }
  return <section className="section" aria-labelledby="private-study-cache">
    <h2 id="private-study-cache">{t('technical.privateCacheTitle')}</h2>
    <div className="card technical-card">
      <p className="small muted">{t('technical.privateCacheNote')}</p>
      <div className="row wrap">
        <button type="button" className="btn btn-sm" disabled={status === 'pending'} onClick={() => void clear()}>{t('technical.clearPrivateCache')}</button>
        {status === 'done' && <span className="small muted" role="status">{t('technical.privateCacheCleared')}</span>}
        {status === 'failed' && <span className="small muted" role="status">{t('technical.privateCacheClearFailed')}</span>}
      </div>
    </div>
  </section>
}
