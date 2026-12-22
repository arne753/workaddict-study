import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { githubAppEnabled } from '../../config/github'
import { seoPageUrl } from '../../app/seoPages'
import { useI18n } from '../../i18n'

const HIGHLIGHTS = ['free', 'repo', 'team', 'timer', 'reports', 'import']

/** Headline, key facts, the start page's buttons (`actions`) and the way to sign in (`signIn`). */
export function LandingHero({ actions, signIn }: { actions: ReactNode; signIn?: ReactNode }) {
  const { t } = useI18n()
  return (
    <section className="landing-hero" aria-labelledby="landing-headline">
      <h1 id="landing-headline">{t('landing.headline')}</h1>
      <p className="landing-subline">{t('landing.subline')}</p>
      <div className="row landing-actions">{actions}</div>
      {signIn}
    </section>
  )
}

export function Highlights() {
  const { t, lang } = useI18n()
  return (
    <section className="landing-section" aria-labelledby="landing-highlights">
      <h2 id="landing-highlights">{t('landing.highlightsTitle')}</h2>
      <ul className="highlights">
        {HIGHLIGHTS.map((key) => (
          <li key={key} className="card highlight">
            <h3>{t(`landing.highlights.${key}Title`)}</h3>
            <p className="muted">{t(`landing.highlights.${key}Text`)}</p>
            {key === 'import' && (
              <a className="highlight-link" href={seoPageUrl('import-from-clockify', lang)}>
                {t('landing.highlights.importGuide')}
              </a>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

export function HowItWorks() {
  const { t } = useI18n()
  const step = (n: number) => (n > 1 && !githubAppEnabled() ? `tokenStep${n}` : `step${n}`)
  return (
    <section className="landing-section" aria-labelledby="landing-steps">
      <h2 id="landing-steps">{t('landing.stepsTitle')}</h2>
      <ol className="steps">
        {[1, 2, 3].map((n) => (
          <li key={n} className="step">
            <span className="step-num" aria-hidden="true">
              {n}
            </span>
            <div className="stack" style={{ gap: 4 }}>
              <h3>{t(`landing.${step(n)}Title`)}</h3>
              <p className="muted">{t(`landing.${step(n)}Text`)}</p>
              {n === 1 && (
                <Link to="/setup" className="step-link">
                  {t('landing.step1Link')}
                </Link>
              )}
              {n === 2 && (
                <Link to="/help/token" target="_blank" rel="noreferrer" className="step-link">
                  {t('landing.step2Link')} <span aria-hidden="true">↗</span>
                </Link>
              )}
              {n === 3 && (
                <Link to="/login" className="step-link">
                  {t('landing.step3Link')}
                </Link>
              )}
            </div>
          </li>
        ))}
      </ol>
      <p className="muted steps-note">{t('landing.inviteHint')}</p>
    </section>
  )
}
