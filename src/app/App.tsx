import { Suspense } from 'react'
import { HashRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom'
import { Spinner } from '../components/bits'
import { labMode, cloudOrigin } from '../features/data/cloud'
import { useAuth } from '../features/auth/AuthContext'
import { GitHubSignInPage } from '../features/auth/GitHubSignInPage'
import { LoginPage } from '../features/auth/LoginPage'
import { useAccess } from '../features/data/hooks'
import { TrackerPage } from '../features/tracker/TrackerPage'
import { DashboardPage } from '../features/tracker/TeamNow'
import { useTimerTitle } from '../features/tracker/useTimerTitle'
import { TimerStopRecovery } from '../features/tracker/TimerStopStatus'
import { HelpOverlayProvider } from '../features/help/HelpOverlayProvider'
import { useI18n } from '../i18n'
import { Layout } from './Layout'
import { lazyWithReload, PageErrorBoundary } from './lazyPage'
import { CalendarPage, PeoplePage, ProjectsPage, SettingsPage, StatsPage } from './workspacePages'
import { ZoneScope } from './ZoneScope'

const StartPage = lazyWithReload(() => import('../features/auth/StartPage'))
const HelpPage = lazyWithReload(() => import('../features/help/HelpPage'))
const FixPage = lazyWithReload(async () => ({ default: (await import('../features/auth/FixPage')).FixPage }))
const SignInPage = lazyWithReload(async () => ({ default: (await import('../features/auth/SignInPage')).SignInPage }))
const ApprovePage = lazyWithReload(async () => ({ default: (await import('../features/onboarding/ApprovePage')).ApprovePage }))
const JoinPage = lazyWithReload(async () => ({ default: (await import('../features/onboarding/JoinPage')).JoinPage }))
const SetupPage = lazyWithReload(async () => ({ default: (await import('../features/onboarding/SetupPage')).SetupPage }))
const AddProjectPage = lazyWithReload(async () => ({ default: (await import('../features/profiles/ProfilePages')).AddProjectPage }))
const ReplaceTokenPage = lazyWithReload(async () => ({ default: (await import('../features/profiles/ProfilePages')).ReplaceTokenPage }))

/** Help pages for visitors who are not signed in, with the public header. */
function PublicHelp() {
  return (
    <Suspense fallback={<Spinner />}>
      <HelpPage shell="public" />
    </Suspense>
  )
}

function WorkspaceManagement() {
  const { t } = useI18n()
  const access = useAccess()
  if (access.isPending) return <Spinner label={t('common.loading')} />
  return access.can('manageWorkspace') ? <Outlet /> : <Navigate to="/dashboard" replace />
}

function TimerTitle() {
  useTimerTitle()
  return null
}

export function App() {
  const { t } = useI18n()
  const { state } = useAuth()

  if (state.status === 'loading') return <Spinner label={t('common.loading')} />

  if (labMode && state.status !== 'ready') return <main className="ob-main">
    <h1>Study sandbox</h1>
    <p>The synthetic workspace is disconnected. Your data stays in Cloudflare D1.</p>
    <button className="btn btn-primary" onClick={() => location.reload()}>Reconnect</button>
  </main>

  return (
    <HashRouter>
      <HelpOverlayProvider signedIn={state.status !== 'loggedOut'}>
        {state.status === 'ready' && <><TimerTitle /><TimerStopRecovery /></>}
        <PageErrorBoundary>
        <Suspense fallback={<Spinner label={t('common.loading')} />}>
        {state.status === 'loggedOut' ? (
          <Routes>
            {!cloudOrigin && <>
              <Route path="setup" element={<SetupPage />} />
              <Route path="join" element={<JoinPage />} />
            </>}
            <Route path="help" element={<PublicHelp />} />
            <Route path="help/:topic" element={<PublicHelp />} />
            <Route path="token-help" element={<Navigate to="/help/token" replace />} />
            <Route path="fix" element={<FixPage />} />
            {!cloudOrigin && <Route path="approve" element={<ApprovePage />} />}
            {!cloudOrigin && <Route path="add-project" element={<AddProjectPage />} />}
            <Route path="replace-token" element={<ReplaceTokenPage />} />
            <Route path="login" element={<SignInPage />} />
            <Route path="github" element={<GitHubSignInPage />} />
            <Route path="*" element={<LoginPage />} />
          </Routes>
        ) : (
          <Routes>
            {!labMode && <>
            {!cloudOrigin && <>
            {/* Owners open the link from a member while signed in; the page has no app chrome. */}
            <Route path="approve" element={<ApprovePage />} />
            {/* Adding a project or replacing a token keeps the current profile signed in. */}
            <Route path="add-project" element={<AddProjectPage />} />
            {/* Setting up or joining another repository adds it as a workspace. */}
            <Route path="setup" element={<SetupPage />} />
            <Route path="join" element={<JoinPage />} />
            </>}
            <Route path="replace-token" element={<ReplaceTokenPage />} />
            <Route path="fix" element={<FixPage />} />
            {/* Finishes "Sign in with GitHub" for another workspace or a new token. */}
            <Route path="github" element={<GitHubSignInPage />} />
            {/* The public start page, for signed-in users; it has no app chrome. */}
            <Route path="start" element={<StartPage />} />
            </>}
            <Route
              element={
                <ZoneScope>
                  <Layout />
                </ZoneScope>
              }
            >
              <Route index element={<TrackerPage />} />
              <Route path="dashboard" element={<DashboardPage />} />
              <Route path="calendar" element={<CalendarPage />} />
              <Route path="stats" element={<StatsPage />} />
              <Route element={<WorkspaceManagement />}>
                <Route path="projects" element={<ProjectsPage />} />
                <Route path="groups" element={<Navigate to="/projects" replace />} />
                <Route path="people" element={<PeoplePage />} />
              </Route>
              <Route path="settings" element={<SettingsPage />} />
              <Route path="connect-ai" element={<Navigate to="/settings" replace />} />
              <Route path="help" element={<HelpPage />} />
              <Route path="help/:topic" element={<HelpPage />} />
              <Route path="token-help" element={<Navigate to="/help/token" replace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        )}
        </Suspense>
        </PageErrorBoundary>
      </HelpOverlayProvider>
    </HashRouter>
  )
}
