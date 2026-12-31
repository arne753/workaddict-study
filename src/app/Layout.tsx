import { Suspense, useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Avatar, Spinner } from '../components/bits'
import { memberName } from '../domain/displayName'
import { Icon, type IconName } from '../components/Icon'
import { TipButton } from '../components/InfoTip'
import { useConfirm } from '../components/Modal'
import { Popover } from '../components/Popover'
import { moveFocus } from '../components/moveFocus'
import { ThemeToggle } from '../components/ThemeToggle'
import { useToast } from '../components/Toasts'
import { formatClock } from '../domain/time'
import { useI18n } from '../i18n'
import { useAuth, useSessionData } from '../features/auth/AuthContext'
import { useNow } from '../features/tracker/useNow'
import { StopOnClosePrompt } from '../features/tracker/StopOnClosePrompt'
import { TimerStopStatus } from '../features/tracker/TimerStopStatus'
import { useStoppedByNotice } from '../features/tracker/useStoppedByNotice'
import { useTimerActions } from '../features/tracker/useTimerActions'
import { preloadWorkspacePage } from './workspacePages'
import { DataProblemsNotice } from '../features/data/DataProblemsNotice'
import { useAccess, useMembers } from '../features/data/hooks'
import { cloudOrigin, labMode } from '../features/data/cloud'
import { useSyncDiagnostics } from '../features/settings/syncDiagnostics'
import { RoleBadge } from '../features/workgroups/RoleBadge'
import { fixPathForProfile } from '../features/profiles/profileNav'
import { ProfileName } from '../features/profiles/StartScreens'
import { NotSavedNotice, PasswordQuestion } from '../features/profiles/VaultNotices'
import { useRunningTimers } from '../features/profiles/timerProbe'
import { tokenOf } from '../features/profiles/vault'
import { useVault } from '../features/profiles/vaultStore'
import { useOpenHelp } from '../features/help/HelpOverlayProvider'
import { PageErrorBoundary } from './lazyPage'
import { Tour } from '../features/help/Tour'
import { Welcome } from '../features/help/Welcome'

const NAV: { to: string; key: string; icon: IconName; tour: string; management?: true }[] = [
  { to: '/dashboard', key: 'nav.dashboard', icon: 'home', tour: 'nav-dashboard' },
  { to: '/', key: 'nav.tracker', icon: 'clock', tour: 'nav-tracker' },
  { to: '/calendar', key: 'nav.calendar', icon: 'calendar', tour: 'nav-calendar' },
  { to: '/stats', key: 'nav.stats', icon: 'chart', tour: 'nav-stats' },
  { to: '/projects', key: 'nav.projects', icon: 'folder', tour: 'nav-groups', management: true },
  { to: '/people', key: 'nav.people', icon: 'users', tour: 'nav-people', management: true },
  { to: '/settings', key: 'nav.settings', icon: 'settings', tour: 'nav-settings' },
]

function focusMenuLink(link: HTMLAnchorElement | null) {
  link?.focus({ preventScroll: true })
}

function HeaderTimer() {
  const { t } = useI18n()
  const { timer, stopTimer, busy } = useTimerActions()
  const now = useNow(!!timer)
  if (!timer) return null
  return (
    <div className="header-timer" title={timer.description || t('common.noDescription')}>
      <span className="desc">{timer.description || t('common.noDescription')}</span>
      <span className="clock" aria-live="off">
        {formatClock(now - new Date(timer.start).getTime())}
      </span>
      <TipButton
        className="stop-btn"
        onClick={stopTimer}
        disabled={busy || timer.id === 'pending'}
        tip={t('timer.stop')}
      >
        <Icon name="stop" size={14} filled />
      </TipButton>
    </div>
  )
}

/**
 * The open workspace, next to the avatar; it opens the switcher and pulses once when the tab
 * switches to another workspace.
 */
function WorkspaceChip({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { t } = useI18n()
  const { session, profileId } = useSessionData()
  const { data } = useVault()
  const repo = session.mode === 'github' ? session.repo : null
  const label = repo
    ? (data?.profiles.find((p) => p.id === profileId)?.label ?? repo)
    : t('profiles.demo')
  const key = repo ?? 'demo'
  const [shown, setShown] = useState(key)
  const [switches, setSwitches] = useState(0)
  if (shown !== key) {
    setShown(key)
    setSwitches((n) => n + 1)
  }
  return (
    <>
      <button
        type="button"
        className="project-chip-btn"
        data-tour="workspace"
        onClick={onToggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('profiles.switcher', { name: label })}
        title={repo && label !== repo ? `${label} (${repo})` : label}
      >
        <span key={switches} className={`project-chip${switches ? ' is-switched' : ''}`}>
          <Icon name="folder" size={14} />
          <span className="project-chip-label">{label}</span>
          <Icon name="chevron" size={12} />
        </span>
      </button>
      <span className="visually-hidden" aria-live="polite">
        {switches ? label : ''}
      </span>
    </>
  )
}

function UserMenu() {
  const { t } = useI18n()
  const { logout, lock, switchProfile, removeProfile } = useAuth()
  const { user, session, profileId } = useSessionData()
  const access = useAccess()
  const person = useMembers({ enabled: false }).data?.find(({ login }) => login === user.login) ?? user
  const { status, data, protection } = useVault()
  const navigate = useNavigate()
  const toast = useToast()
  const confirm = useConfirm()
  const openHelp = useOpenHelp()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  const profiles =
    status === 'unlocked' && data
      ? [...data.profiles].sort((a, b) => a.label.localeCompare(b.label))
      : []
  const others = profiles.filter((p) => p.id !== profileId).map((p) => p.id)
  const running = useRunningTimers(data, others, open)
  const active = profiles.find((p) => p.id === profileId)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const close = () => setOpen(false)

  const switchTo = async (id: string) => {
    close()
    try {
      await switchProfile(id)
      navigate('/')
    } catch {
      toast.error(t('profiles.switchFailed'))
    }
  }

  const remove = async () => {
    if (!active) return
    close()
    const ok = await confirm({
      message: t('profiles.removeConfirm', { repo: active.label }),
      confirmLabel: t('profiles.remove'),
    })
    if (!ok) return
    await removeProfile(active.id)
    navigate('/')
  }

  return (
    <div className="user-menu" ref={ref}>
      <WorkspaceChip open={open} onToggle={() => setOpen((o) => !o)} />
      <TipButton
        className="btn btn-icon"
        data-tour="menu"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        tip={user.login}
      >
        <Avatar member={user} large />
      </TipButton>
      {open && (
        <div className="menu" role="menu">
          <div className="menu-label">
            <strong title={`@${user.login}`}>{memberName(person)}</strong> <RoleBadge role={access.role} owner={access.owner} />
            <br />
            {session.mode === 'github' ? session.repo : 'demo'}
          </div>
          {profiles.length > 0 && (
            <>
              <div className="menu-section" aria-hidden="true">
                {t('profiles.title')}
              </div>
              {profiles.map((p) => {
                const rejected = tokenOf(data!, p)?.rejected
                const current = p.id === profileId
                return rejected ? (
                  <Link
                    key={p.id}
                    className="menu-item"
                    role="menuitem"
                    to={fixPathForProfile(p)}
                    onClick={close}
                  >
                    <ProfileName profile={p} />
                    <span className="chip chip-warning">{t('profiles.tokenRejected')}</span>
                  </Link>
                ) : (
                  <button
                    key={p.id}
                    className="menu-item"
                    role="menuitemradio"
                    aria-checked={current}
                    aria-current={current ? 'true' : undefined}
                    onClick={() => (current ? close() : void switchTo(p.id))}
                  >
                    <span style={{ width: 16, display: 'inline-flex' }}>
                      {current && <Icon name="check" size={16} />}
                    </span>
                    <ProfileName profile={p} />
                    {running.has(p.id) && (
                      <span
                        className="timer-dot"
                        role="img"
                        aria-label={t('profiles.timerRunning')}
                        title={t('profiles.timerRunning')}
                      />
                    )}
                  </button>
                )
              })}
            </>
          )}
          {labMode && ['you', 'sam', 'kim', 'alex'].map((actor) =>
            <a className="menu-item" role="menuitem" key={actor} href={`?as=${actor}#/dashboard`}>{actor}</a>)}
          {!cloudOrigin && session.mode === 'github' && (
            <Link className="menu-item" role="menuitem" to="/add-project" onClick={close}>
              <Icon name="plus" size={16} />
              {t('profiles.add')}
            </Link>
          )}
          <div className="menu-divider" />
          {!labMode && <Link className="menu-item" role="menuitem" to="/start" onClick={close}>
            <Icon name="home" size={16} />
            {t('nav.startPage')}
          </Link>}
          <Link className="menu-item" role="menuitem" to="/settings" onClick={close}>
            <Icon name="settings" size={16} />
            {t('nav.settings')}
          </Link>
          <button
            className="menu-item"
            role="menuitem"
            onClick={() => {
              close()
              openHelp()
            }}
          >
            <Icon name="help" size={16} />
            {t('help.title')}
          </button>
          {profileId ? (
            <>
              <button className="menu-item" role="menuitem" onClick={() => void remove()}>
                <Icon name="trash" size={16} />
                {t('profiles.removeThis')}
              </button>
              {protection === 'password' && (
                <button className="menu-item" role="menuitem" onClick={() => void lock()}>
                  <Icon name="lock" size={16} />
                  {t('profiles.lock')}
                </button>
              )}
            </>
          ) : (
            <button className="menu-item" role="menuitem" onClick={() => void logout()}>
              <Icon name="logout" size={16} />
              {t('nav.logout')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}


export function Layout() {
  const { t } = useI18n()
  const { adapter, session, user } = useSessionData()
  const { pathname } = useLocation()
  const access = useAccess()
  const manage = access.can('manageWorkspace')
  const navigation = manage ? NAV : NAV.filter((item) => !item.management)
  const primary = navigation.filter(({ to }) => ['/', '/dashboard', '/calendar', '/stats'].includes(to))
  const secondary = navigation.filter((item) => !primary.includes(item))
  useStoppedByNotice()
  useSyncDiagnostics(adapter, session.mode === 'github' && access.owner && !access.isError)

  return (
    <div className="app">
      <header className="header">
        <Link to="/" className="brand" aria-label={t('common.appName')}>
          <span className="brand-mark"><Icon name="clock" size={14} /></span>
          <span>{t('common.appName')}</span>
        </Link>
        <span className="spacer" />
        <HeaderTimer />
        <ThemeToggle />
        <UserMenu />
      </header>

      <nav className="nav" aria-label="Main">
        {navigation.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === '/'} data-tour={n.tour}
            onPointerEnter={() => preloadWorkspacePage(n.to)} onFocus={() => preloadWorkspacePage(n.to)}>
            <Icon name={n.icon} size={17} />
            {t(n.key)}
          </NavLink>
        ))}
      </nav>

      <main className="main" data-page={pathname === '/' ? 'tracker' : pathname.split('/')[1]}>
        {labMode && <div className="banner banner-warning" role="note">
          Public Cloudflare sandbox · Signed in as {user.login}. Use fictional data only. Anyone can view or change it.
        </div>}
        {adapter.readOnly && <div className="banner banner-warning">{t('readOnly')}</div>}
        <NotSavedNotice />
        <PasswordQuestion />
        <DataProblemsNotice />
        <TimerStopStatus />
        <StopOnClosePrompt />
        {/* Keyed by path so an error on one page clears when the user navigates away. */}
        <PageErrorBoundary key={pathname}>
          <Suspense fallback={<Spinner />}>
            <Outlet />
          </Suspense>
        </PageErrorBoundary>
      </main>

      <Welcome isDemo={session.mode === 'demo'} />
      <Tour isDemo={session.mode === 'demo'} />

      <nav className="bottom-nav" data-collapsible={manage || undefined} aria-label="Main">
        {navigation.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === '/'} data-tour={n.tour} className={({ isActive }) =>
            `mobile-nav-tab${isActive ? ' active' : ''}${n.to === '/dashboard' ? ' mobile-nav-dashboard' : ''}${primary.includes(n) ? '' : ' mobile-nav-secondary'}`}>
            <Icon name={n.icon} size={20} />
            <span>{t(n.key)}</span>
          </NavLink>
        ))}
        {manage && <div className="mobile-nav-more"><Popover label={t('nav.more')} align="end" hasPopup="menu" restoreFocus
          buttonClassName={`mobile-nav-tab${secondary.some(({ to }) => pathname === to) ? ' active' : ''}`}
          popClassName="mobile-nav-pop" button={<><Icon name="menu" size={20} /><span>{t('nav.more')}</span></>}>
          {(close) => <div role="menu" aria-label={t('nav.more')} onKeyDown={moveFocus}>
            {secondary.map((item, index) => <NavLink key={item.to} to={item.to} role="menuitem" className="picker-option"
              ref={index === 0 ? focusMenuLink : undefined} onClick={close} data-tour={item.tour}>
              <Icon name={item.icon} size={18} /><span>{t(item.key)}</span>
            </NavLink>)}
          </div>}
        </Popover></div>}
      </nav>
    </div>
  )
}
