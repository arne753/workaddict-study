import { useId, useMemo, useSyncExternalStore } from 'react'
import { useI18n } from '../../i18n'
import type { GitHubApiUsage } from '../../storage/github/apiUsage'
import { useNow } from '../tracker/useNow'

const MAX_AGE_MS = 5 * 60_000

export function GitHubApiUsageSection({ usage }: { usage: GitHubApiUsage }) {
  const { t, lang, dateTime } = useI18n()
  const title = useId()
  const { quota, throttle } = useSyncExternalStore(usage.subscribe, usage.getSnapshot)
  const now = useNow(Boolean(quota || throttle))
  const stale = quota && (now >= quota.resetAt || now - quota.observedAt >= MAX_AGE_MS)
  const rateLimited = throttle && throttle.until > now ? throttle : undefined
  const low = quota && !stale && quota.remaining / quota.limit <= 0.1
  const warning = rateLimited?.kind ?? (low ? quota.remaining === 0 ? 'primary' : 'low' : undefined)
  const numbers = useMemo(() => ({
    count: new Intl.NumberFormat(lang),
    percent: new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1 }),
  }), [lang])
  const percent = quota && numbers.percent.format(quota.used / quota.limit)
  const delay = (until: number) => until - now < 60_000
    ? t('apiUsage.lessThanMinute')
    : t('apiUsage.minutes', { count: Math.ceil((until - now) / 60_000) })
  return (
    <section className="section" aria-labelledby={title}>
      <h2 id={title}>{t('apiUsage.title')}</h2>
      <div className="card api-usage">
        {quota ? (
          <>
            <div className="row wrap api-usage-summary">
              <strong>{t('apiUsage.used', { used: numbers.count.format(quota.used), limit: numbers.count.format(quota.limit) })}</strong>
              <span className="small muted">{t('apiUsage.percent', { percent })}</span>
            </div>
            <progress aria-label={t('apiUsage.title')} value={Math.min(quota.used, quota.limit)} max={quota.limit} />
            <div className="row wrap api-usage-summary small muted">
              <span>{t('apiUsage.remaining', { remaining: numbers.count.format(quota.remaining) })}</span>
              {!stale && <span>{t('apiUsage.reset', { time: delay(quota.resetAt) })}</span>}
            </div>
            <p className="small muted">{t('apiUsage.updated', { time: dateTime(quota.observedAt) })}</p>
            {stale && <p className="small muted">{t('apiUsage.stale')}</p>}
          </>
        ) : <p className="small muted">{t('apiUsage.unavailable')}</p>}
        {warning && <p className="small api-usage-warning">
          {t(`apiUsage.${warning}`)} {rateLimited && t('apiUsage.retry', { time: delay(rateLimited.until) })}
        </p>}
        <p className="small muted">{t('apiUsage.personal')}</p>
      </div>
    </section>
  )
}
