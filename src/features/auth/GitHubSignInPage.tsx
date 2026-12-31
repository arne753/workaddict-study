import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { Spinner } from '../../components/bits'
import { Icon } from '../../components/Icon'
import { SiteFooter } from '../../components/SiteFooter'
import { useI18n } from '../../i18n'
import { cloudLogin, cloudOrigin } from '../data/cloud'
import { listAppRepositories, type ReachableRepo } from '../../storage'
import { GitHubClient } from '../../storage/github/client'
import { profileForRepo, tokenOf, type VaultData } from '../profiles/vault'
import { UnlockForm } from '../profiles/VaultForms'
import { useVault } from '../profiles/vaultStore'
import { useAuth } from './AuthContext'
import {
  finishGitHubSignIn,
  heldGitHubSignIn,
  startGitHubSignIn,
  type GitHubSignInContext,
} from './githubSignIn'
import { PublicHeader } from './PublicHeader'
import { RepoPicker } from './RepoPicker'
import { githubApiIssue, oauthAdvice, type OAuthIssue } from './oauthIssues'
import { addsWorkspace, useSignIn } from './useSignIn'

/** "Sign in with GitHub": leaves for GitHub's authorization page (design D2). */
export function GitHubSignInButton({
  context,
  label,
  className = 'btn btn-primary btn-lg',
}: {
  context: GitHubSignInContext
  label?: string
  className?: string
}) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const go = async () => {
    setBusy(true)
    setFailed(false)
    try {
      await startGitHubSignIn(context)
    } catch {
      // sessionStorage or WebCrypto unavailable
      setBusy(false)
      setFailed(true)
    }
  }
  return (
    <>
      <button type="button" className={className} disabled={busy} onClick={() => void go()}>
        <Icon name="github" size={18} />
        {busy ? t('github.redirecting') : (label ?? t('github.signIn'))}
      </button>
      {failed && (
        <p className="small ob-invalid" role="alert">
          <code>oauth_start_failed</code>{' '}
          {t('github.startFailed')}
        </p>
      )}
    </>
  )
}

/** Where a cancelled GitHub sign-in returns to. */
function backPathFor(context: GitHubSignInContext | undefined, signedIn: boolean): string {
  const hint = context?.repoHint ? `?repo=${context.repoHint}` : ''
  switch (context?.from) {
    case 'join':
      return hint ? `/join${hint}` : '/login'
    case 'setup':
      return '/setup?step=signIn'
    case 'add':
      return '/add-project'
    case 'profile':
      return '/'
    default:
      return signedIn ? '/add-project' : '/login'
  }
}

function loginFailedPath(context: GitHubSignInContext | undefined, reason: OAuthIssue): string {
  const query = new URLSearchParams({ e: 'loginFailed', from: context?.from ?? 'start', reason })
  if (context?.repoHint) query.set('repo', context.repoHint)
  return `/fix?${query}`
}

/** Workspaces that already exist are not offered again (one workspace per repository). */
function unadded(repos: ReachableRepo[], data: VaultData | null): ReachableRepo[] {
  return data ? repos.filter((r) => !profileForRepo(data, r.full_name)) : repos
}

type Loaded =
  | { kind: 'loading' }
  | { kind: 'ready'; login: string; repos: ReachableRepo[] }
  | { kind: 'error'; reason: OAuthIssue }

/** The repositories and the GitHub login for an app token. */
function useReachable(token: string | undefined): Loaded {
  const [state, setState] = useState<{ token?: string; loaded: Loaded }>({
    loaded: { kind: 'loading' },
  })
  useEffect(() => {
    if (!token) return
    let live = true
    void (async () => {
      let stage: 'identity' | 'repositories' = 'identity'
      try {
        if (cloudOrigin) {
          const { user, repo } = await cloudLogin(token)
          if (live) setState({ token, loaded: { kind: 'ready', login: user.login, repos: [repo] } })
          return
        }
        const client = new GitHubClient({ token })
        const user = await client.get<{ login: string }>('/user')
        if (!user?.login || typeof user.login !== 'string') throw new Error('Missing GitHub login')
        if (!live) return
        stage = 'repositories'
        const repos = await listAppRepositories(token)
        if (live) {
          setState({ token, loaded: { kind: 'ready', login: user.login, repos: repos.filter((repo) => repo.private === true) } })
        }
      } catch (error) {
        if (live) setState({ token, loaded: { kind: 'error', reason: githubApiIssue(error, stage) } })
      }
    })()
    return () => {
      live = false
    }
  }, [token])
  return state.token === token ? state.loaded : { kind: 'loading' }
}

/**
 * `#/github`: finishes a GitHub sign-in and shows the repository picker. Replacing a workspace's
 * token skips the picker, because the repository is known.
 */
export function GitHubSignInPage() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const signedIn = useAuth().state.status === 'ready'
  const { data } = useVault()
  const [pending] = useState(finishGitHubSignIn)
  const [token, setToken] = useState(() => (pending ? undefined : heldGitHubSignIn()))

  useEffect(() => {
    if (!pending) return
    let live = true
    void pending.then((result) => {
      if (!live) return
      if (result.kind === 'token') setToken({ token: result.token, context: result.context })
      else if (result.kind === 'denied')
        navigate(backPathFor(result.context, signedIn), {
          replace: true,
          state: { github: 'denied' },
        })
      else if (result.kind === 'failed')
        navigate(loginFailedPath(result.context, result.reason), { replace: true })
      // `restarted`: the browser is on its way to GitHub.
    })
    return () => {
      live = false
    }
  }, [pending, navigate, signedIn])

  const loaded = useReachable(token?.token)

  if (!pending && !token) return <Navigate to="/" replace />

  const context = token?.context
  let body
  if (!token || loaded.kind === 'loading') {
    body = <Spinner label={t(token ? 'github.loadingRepos' : 'github.finishing')} />
  } else if (loaded.kind === 'error') {
    return <Navigate to={loginFailedPath(context, loaded.reason)} replace />
  } else if (context?.from === 'profile') {
    body = <ReplaceWithApp token={token.token} login={loaded.login} context={context} />
  } else {
    body = (
      <RepoPicker
        token={token.token}
        login={loaded.login}
        repos={
          addsWorkspace(context?.from ?? 'start', signedIn)
            ? unadded(loaded.repos, data)
            : loaded.repos
        }
        from={context?.from ?? 'start'}
        preselect={context?.repoHint}
        header={
          <div className="stack" style={{ gap: 4 }}>
            <h1 className="signin-title">{t('github.pickerTitle')}</h1>
            <p className="muted small">{t('github.pickerIntro', { login: loaded.login })}</p>
          </div>
        }
      />
    )
  }

  return (
    <div className="landing">
      <PublicHeader />
      <main className="signin-main">
        <Link to={backPathFor(context, signedIn)} className="ob-back">
          ← {t('profiles.back')}
        </Link>
        {body}
      </main>
      <SiteFooter />
    </div>
  )
}

/** "Sign in with GitHub again" for a workspace: the new token replaces the old one everywhere. */
function ReplaceWithApp({
  token,
  login,
  context,
}: {
  token: string
  login: string
  context: GitHubSignInContext
}) {
  const { t } = useI18n()
  const { data, ready, status, vault } = useVault()
  const { submit } = useSignIn()
  const profile = data?.profiles.find((p) => p.id === context.profileId)
  const expectedLogin = data && profile ? tokenOf(data, profile)?.login : undefined
  const sameAccount = expectedLogin?.toLowerCase() === login.toLowerCase()
  const started = useRef(false)
  useEffect(() => {
    if (!profile || !sameAccount || started.current) return
    started.current = true
    void submit(
      { token, repo: profile.repo, save: true, from: 'profile', profileId: profile.id },
      { replace: true },
    )
  }, [profile, sameAccount, submit, token])
  if (!ready) return <Spinner label={t('login.checking')} />
  if (status === 'locked') {
    return (
      <div className="card task-card stack">
        <p>{t('profiles.unlockToSave')}</p>
        <UnlockForm onUnlock={(password) => vault.unlock(password)} />
      </div>
    )
  }
  if (!profile || !expectedLogin) return <Navigate to="/" replace />
  if (!sameAccount) {
    return (
      <div className="card task-card stack">
        <p role="alert">{t('github.renewWrongAccount', { login, expectedLogin })}</p>
        <GitHubSignInButton context={context} label={t('github.signInAgain')} />
      </div>
    )
  }
  return <Spinner label={t('login.checking')} />
}

/**
 * "+ Add workspace" with a stored app token: the repositories it reaches that are not yet
 * workspaces, added without a new authorization (design D6).
 */
export function AppRepoList({ token, preselect }: { token: string; preselect?: string }) {
  const { t } = useI18n()
  const { data } = useVault()
  const loaded = useReachable(token)
  if (loaded.kind === 'loading') return <Spinner label={t('github.loadingRepos')} />
  if (loaded.kind === 'error') {
    return (
      <div className="card task-card stack">
        <p>{t(`github.issueAdvice.${oauthAdvice(loaded.reason)}`)}</p>
        <p className="muted small">{t('github.issueCode')} <code>{loaded.reason}</code></p>
        <GitHubSignInButton context={{ from: 'add' }} label={t('github.signInAgain')} />
      </div>
    )
  }
  return (
    <RepoPicker
      token={token}
      login={loaded.login}
      repos={unadded(loaded.repos, data)}
      from="add"
      preselect={preselect}
    />
  )
}
