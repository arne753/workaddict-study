import { loginPattern, type Account } from '../../messaging-core'

export const MAX_MEMBERS = 50
const repoPattern = /^[a-z\d][a-z\d-]{0,38}\/[a-z\d._-]{1,100}$/
const branchPattern = /^(?!.*(?:\.\.|\/\/|@\{|\/$))[a-zA-Z0-9][a-zA-Z0-9_./-]{0,127}$/

export type Workspace = { repo: string; branch: string; id: number }
export const workspaceKey = ({ id, branch }: Workspace) => `${id}:${branch}`

export function configuredWorkspaces(value: string) {
  const parsed: unknown = JSON.parse(value)
  if (!Array.isArray(parsed) || !parsed.length || parsed.length > 10) throw new Error('Invalid messaging workspace configuration')
  const workspaces: Workspace[] = parsed.map((item: Partial<Workspace> | null) => {
    if (!item || typeof item.repo !== 'string' || !repoPattern.test(item.repo) ||
        typeof item.branch !== 'string' || !branchPattern.test(item.branch) ||
        typeof item.id !== 'number' || !Number.isSafeInteger(item.id) || item.id < 1) {
      throw new Error('Invalid messaging workspace configuration')
    }
    return { repo: item.repo, branch: item.branch, id: item.id }
  })
  if (new Set(workspaces.map(workspaceKey)).size !== workspaces.length ||
      new Set(workspaces.map(({ repo, branch }) => `${repo}:${branch}`)).size !== workspaces.length) {
    throw new Error('Duplicate messaging workspace configuration')
  }
  return workspaces
}

type GitHubAccount = { id?: number; login?: string; type?: string; permissions?: { push?: boolean } }
type Repo = { id?: number; full_name?: string; private?: boolean; permissions?: { push?: boolean } }
type Ref = { ref?: string; object?: { type?: string } }
type Installations = { installations?: { app_slug?: string; account?: { login?: string }; repository_selection?: string; suspended_at?: string | null }[] }

function account(value: GitHubAccount): Account | null {
  const login = typeof value?.login === 'string' ? value.login.toLowerCase() : ''
  return value?.type === 'User' && typeof value.id === 'number' && Number.isSafeInteger(value.id) && value.id > 0 && loginPattern.test(login)
    ? { id: String(value.id), login } : null
}

export class GitHubVerificationError extends Error {
  constructor(readonly status: number, readonly retryAfter?: number) { super('GitHub membership verification failed') }
}

function rateDelay(headers: Headers) {
  const seconds = Number(headers.get('retry-after'))
  const reset = Number(headers.get('x-ratelimit-reset'))
  return seconds > 0 ? Math.ceil(seconds) : Math.max(60, Math.ceil(reset - Date.now() / 1000))
}

async function secondaryLimit(response: Response) {
  if (response.status !== 403) return false
  if (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')) return true
  const body: unknown = await response.json().catch(() => null)
  const message = (body as { message?: unknown } | null)?.message
  return typeof message === 'string' && /(?:secondary rate limit|api rate limit exceeded|abuse detection)/i.test(message)
}

export async function verifyMembership(workspace: Workspace, slug: string, token: string, fetchFn: typeof fetch, signal: AbortSignal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(8_000)])
  async function get<T>(path: string): Promise<T> {
    const response = await fetchFn(`https://api.github.com${path}`, {
      redirect: 'manual', signal: deadline, cache: 'no-store',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Workaddict-Study-Messaging' },
    })
    if (response.status === 429 || await secondaryLimit(response)) {
      throw new GitHubVerificationError(429, rateDelay(response.headers))
    }
    if (response.status === 401) throw new GitHubVerificationError(401)
    if (response.status === 403 || response.status === 404) throw new GitHubVerificationError(403)
    if (!response.ok) throw new GitHubVerificationError(503)
    return response.json() as Promise<T>
  }

  const owner = workspace.repo.split('/')[0]
  const installations = await get<Installations>('/user/installations?per_page=100')
  if (!installations.installations?.some((installation) => installation.app_slug === slug && !installation.suspended_at &&
      installation.repository_selection === 'selected' && installation.account?.login?.toLowerCase() === owner)) {
    throw new GitHubVerificationError(403)
  }

  const base = `/repos/${workspace.repo}`
  const [viewer, repo, ref, collaborators] = await Promise.all([
    get<GitHubAccount>('/user'),
    get<Repo>(base),
    get<Ref>(`${base}/git/ref/heads/${workspace.branch.split('/').map(encodeURIComponent).join('/')}`),
    get<GitHubAccount[]>(`${base}/collaborators?per_page=${MAX_MEMBERS + 1}`),
  ])
  const identity = account(viewer)
  if (!identity || repo.private !== true || repo.id !== workspace.id || repo.full_name?.toLowerCase() !== workspace.repo ||
      ref.ref !== `refs/heads/${workspace.branch}` || ref.object?.type !== 'commit' ||
      repo.permissions?.push !== true || !Array.isArray(collaborators) || collaborators.length > MAX_MEMBERS) {
    throw new GitHubVerificationError(403)
  }
  const accounts = collaborators.flatMap((item) => {
    const verified = item?.permissions?.push === true ? account(item) : null
    return verified ? [verified] : []
  }).sort((first, second) => first.login.localeCompare(second.login))
  if (!accounts.some(({ id, login }) => id === identity.id && login === identity.login) ||
      new Set(accounts.map(({ id }) => id)).size !== accounts.length || new Set(accounts.map(({ login }) => login)).size !== accounts.length) {
    throw new GitHubVerificationError(403)
  }
  return { identity, accounts }
}
