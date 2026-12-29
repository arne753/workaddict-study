import { useQuery } from '@tanstack/react-query'
import { Suspense, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  APP_VERSION,
  AUTHOR_NAME,
  AUTHOR_URL,
  ISSUES_URL,
  LICENSE_NAME,
  LICENSE_URL,
  REPO_NAME,
  REPO_URL,
  SECURITY_URL,
} from '../../app/about'
import { lazyWithReload } from '../../app/lazyPage'
import { Avatar } from '../../components/bits'
import { memberName } from '../../domain/displayName'
import { Icon } from '../../components/Icon'
import { LANGUAGES, setLanguage, useI18n, type Language } from '../../i18n'
import type { TimeFormat } from '../../domain/time'
import { getGitHubApiUsage } from '../../storage/github/githubAdapter'
import { setTheme, useThemePref, type ThemePref } from '../../theme'
import { ThemeFamilyPicker } from './ThemeFamilyPicker'
import { setTimeFormat, useTimeFormat } from '../../timeFormat'
import { useSessionData } from '../auth/AuthContext'
import { tokenKind } from '../auth/session'
import { githubLinks } from '../onboarding/githubLinks'
import { useAccess, useMembers } from '../data/hooks'
import { useErrorToast } from '../data/useErrorText'
import { downloadBackup } from '../export/backup'
import { ProfilesSection } from '../profiles/ProfilesSection'
import { setStopOnClose, useStopOnClose } from '../tracker/stopOnClose'
import { ReassignEntriesModal } from './ReassignEntries'
import { ShiftEntriesModal } from './ShiftEntries'
import { RoleBadge } from '../workgroups/RoleBadge'
import { GitHubApiUsageSection } from './GitHubApiUsageSection'
import { WorkspaceDiagnostics } from './WorkspaceDiagnostics'
import { cloudOrigin, labMode } from '../data/cloud'
import { PrivateCacheSection } from './PrivateCacheSection'
import { TimeZoneSection } from './TimeZoneSection'
import { DisplayNameEditor } from './DisplayNameEditor'
import './settings.css'

const ImportWizard = lazyWithReload(() => import('../import/ImportWizard'))

export default function SettingsPage() {
  const { t, lang } = useI18n()
  const { user, session, adapter } = useSessionData()
  const roster = useMembers()
  const member = roster.data?.find(({ login }) => login === user.login) ?? user
  const theme = useThemePref()
  const timeFormat = useTimeFormat()
  const stopOnClose = useStopOnClose()
  const access = useAccess()
  const apiUsage = session.mode === 'github' && access.owner && !access.isError ? getGitHubApiUsage(adapter) : undefined
  const onError = useErrorToast()
  const [backingUp, setBackingUp] = useState(false)
  const [importing, setImporting] = useState(false)
  const [reassigning, setReassigning] = useState(false)
  const [shifting, setShifting] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const canManageData = access.can('import')
  const repoEmpty = useQuery({
    queryKey: ['importAvailable'],
    queryFn: () => adapter.isEmpty(),
    enabled: advancedOpen && canManageData && !adapter.readOnly,
  }).data

  const backup = async () => {
    setBackingUp(true)
    try {
      await downloadBackup(adapter)
    } catch (e) {
      onError(e)
    } finally {
      setBackingUp(false)
    }
  }

  return (
    <>
      <div className="page-head">
        <h1>{t('settings.title')}</h1>
        <Link className="btn" to="/help" data-tour="help-link">
          {t('settings.helpLink')}
        </Link>
      </div>

      <div className="settings-overview">
        <div className="settings-preferences">
          <section className="section settings-appearance">
            <h2>{t('settings.appearance')}</h2>
            <div className="card settings-list">
              <label className="settings-row">
                <span>{t('settings.language')}</span>
                <select
                  className="select"
                  value={lang}
                  onChange={(e) => setLanguage(e.target.value as Language)}
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="settings-row">
                <span>{t('settings.theme')}</span>
                <select
                  className="select"
                  value={theme}
                  onChange={(e) => setTheme(e.target.value as ThemePref)}
                >
                  <option value="system">{t('settings.themeSystem')}</option>
                  <option value="light">{t('settings.themeLight')}</option>
                  <option value="dark">{t('settings.themeDark')}</option>
                </select>
              </label>
              <label className="settings-row">
                <span>{t('settings.timeFormat')}</span>
                <select
                  className="select"
                  value={timeFormat}
                  onChange={(e) => setTimeFormat(e.target.value as TimeFormat)}
                >
                  <option value="24h">{t('settings.timeFormat24')}</option>
                  <option value="12h">{t('settings.timeFormat12')}</option>
                </select>
              </label>
            </div>
            <ThemeFamilyPicker />
          </section>

          <TimeZoneSection />

        <section className="section">
          <h2>{t('settings.timer')}</h2>
          <div className="card settings-list">
            <div className="settings-row">
              <div className="stack" style={{ gap: 2 }}>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={stopOnClose}
                    onChange={(e) => setStopOnClose(e.target.checked)}
                  />
                  <span>{t('settings.stopOnClose')}</span>
                </label>
                <span className="muted small">{t('settings.stopOnCloseHint')}</span>
              </div>
            </div>
          </div>
        </section>
        </div>
        <div className="settings-account">
          <section className="section">
            <h2>{t('settings.connection')}</h2>
            <div className="card settings-list">
              {session.mode === 'demo' ? (
                <div className="settings-row">
                  <span className="muted">{t('settings.demoMode')}</span>
                </div>
              ) : (
                <div className="settings-row">
                  {cloudOrigin ? <><span>Cloudflare D1</span><code>{session.repo}</code></> : <>
                  <span>{t('settings.repo')}</span>
                  <a href={`https://github.com/${session.repo}`} target="_blank" rel="noreferrer">
                    <code>{session.repo}</code>
                  </a></>}
                </div>
              )}
              {session.mode === 'github' && tokenKind(session.token) === 'classic' && (
                <div className="settings-row">
                  <div className="banner banner-warning" role="note">
                    {t('settings.classicToken')}
                    {Array.isArray(session.scopes) && session.scopes.includes('repo') && (
                      <> {t('settings.classicTokenRepo')}</>
                    )}
                  </div>
                </div>
              )}
              {session.mode === 'github' && tokenKind(session.token) === 'app' && (
                <div className="settings-row">
                  <span>{t('settings.githubApp')}</span>
                  <a href={githubLinks.authorizedApps()} target="_blank" rel="noreferrer">
                    {t('settings.githubAppLink')} ↗
                  </a>
                </div>
              )}
              <div className="settings-row">
                <span>{t('settings.user')}</span>
                <span className="row settings-user">
                  <Avatar member={user} />
                  <strong title={`@${user.login}`}>{memberName(member)}</strong>
                  <RoleBadge role={access.role} owner={access.owner} />
                </span>
              </div>
            </div>
            {!adapter.readOnly && roster.data && <DisplayNameEditor key={user.login} member={member} />}
            {!labMode && <ProfilesSection />}
          </section>
          {apiUsage && <><GitHubApiUsageSection usage={apiUsage} /><WorkspaceDiagnostics /></>}
          {!labMode && session.mode === 'github' && <PrivateCacheSection />}
        </div>
      </div>

      {canManageData && (
        <details
          className="card settings-disclosure"
          onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
        >
          <summary>{t('settings.advancedData')}</summary>
          {advancedOpen && (
            <div className="settings-list">
              <div className="settings-row">
                <span className="muted small" style={{ flex: '1 1 260px' }}>
                  {t('settings.backupHint')}
                </span>
                <button className="btn" onClick={backup} disabled={backingUp}>
                  <Icon name="download" size={16} />
                  {t('settings.downloadBackup')}
                </button>
              </div>
              <div className="settings-row">
                <Link to="/stats">{t('settings.statisticsExport')}</Link>
                <a
                  href={`${REPO_URL}/blob/main/DEPLOYMENT.md#real-data-backup-cutover-and-rollback-approval-required`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t('settings.recoveryGuide')} ↗
                </a>
              </div>
              {!labMode && !adapter.readOnly && access.can('import') && (!cloudOrigin || repoEmpty) && (
                <div className="settings-row">
                  <span className="muted small" style={{ flex: '1 1 260px' }}>
                    {t('import.settingsHint')}
                    {repoEmpty === false && (
                      <>
                        <br />
                        <strong>{t('import.replaceHint')}</strong>
                      </>
                    )}
                  </span>
                  <button
                    className="btn"
                    onClick={() => setImporting(true)}
                    disabled={adapter.readOnly}
                  >
                    {t('import.start')}
                  </button>
                </div>
              )}
              {!adapter.readOnly && access.can('reassignEntries') && (
                <div className="settings-row">
                  <span className="muted small" style={{ flex: '1 1 260px' }}>
                    {t('reassign.settingsHint')}
                  </span>
                  <button
                    className="btn"
                    onClick={() => setReassigning(true)}
                    disabled={adapter.readOnly}
                  >
                    {t('reassign.start')}
                  </button>
                </div>
              )}
              {!adapter.readOnly && access.can('shiftEntries') && (
                <div className="settings-row">
                  <span className="muted small" style={{ flex: '1 1 260px' }}>
                    {t('shift.settingsHint')}
                  </span>
                  <button
                    className="btn"
                    onClick={() => setShifting(true)}
                    disabled={adapter.readOnly}
                  >
                    {t('shift.start')}
                  </button>
                </div>
              )}
            </div>
          )}
        </details>
      )}

      <details className="card settings-disclosure">
        <summary>{t('settings.about')}</summary>
        <div className="settings-list">
          <div className="settings-row">
            <span>{t('settings.version')}</span>
            <code>v{APP_VERSION}</code>
          </div>
          <div className="settings-row">
            <span>{t('settings.madeBy')}</span>
            <a href={AUTHOR_URL} target="_blank" rel="noreferrer">
              {AUTHOR_NAME}
            </a>
          </div>
          <div className="settings-row">
            <span>{t('settings.source')}</span>
            <a className="row" href={REPO_URL} target="_blank" rel="noreferrer">
              <Icon name="github" size={16} />
              <code>{REPO_NAME}</code>
            </a>
          </div>
          <div className="settings-row">
            <span>{t('settings.feedback')}</span>
            <a href={ISSUES_URL} target="_blank" rel="noreferrer">
              {t('settings.reportIssue')}
            </a>
          </div>
          <div className="settings-row">
            <span>{t('settings.security')}</span>
            <a href={SECURITY_URL} target="_blank" rel="noreferrer">
              {t('settings.securityPolicy')}
            </a>
          </div>
          <div className="settings-row">
            <span>{t('settings.license')}</span>
            <a href={LICENSE_URL} target="_blank" rel="noreferrer">
              {LICENSE_NAME}
            </a>
          </div>
        </div>
      </details>

      {canManageData && !adapter.readOnly && importing && (
        <Suspense fallback={null}>
          <ImportWizard onClose={() => setImporting(false)} />
        </Suspense>
      )}
      {canManageData && !adapter.readOnly && reassigning && (
        <ReassignEntriesModal onClose={() => setReassigning(false)} />
      )}
      {canManageData && !adapter.readOnly && shifting && (
        <ShiftEntriesModal onClose={() => setShifting(false)} />
      )}
    </>
  )
}
