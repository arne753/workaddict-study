import type { Member } from '../../domain/types'
import { isStorageError, StorageError } from '../errors'
import { RepoAdapter } from '../repoAdapter'
import type { Collaborator, Identity, StorageAdapter } from '../types'
import type { GitHubApiUsage } from './apiUsage'
import { createBlobCache, type BlobCache } from './blobCache'
import { GitHubClient } from './client'
import { GitHubFileStore } from './githubStore'
import { repositoryMeasurement } from './repositoryMetrics'

interface GitHubUser {
  login: string
  avatar_url: string
  name?: string | null
}

export type GitHubOwnerType = 'User' | 'Organization'

interface GitHubAccount {
  login: string
  type: GitHubOwnerType | string
}

export interface GitHubRepoInfo {
  id?: number
  full_name: string
  owner?: GitHubAccount
  default_branch: string
  private: boolean
  size?: number
  visibility?: string
  permissions?: { push?: boolean; pull?: boolean; admin?: boolean }
}

/** How long a fetched admin permission is reused before asking GitHub again. */
const ADMIN_TTL_MS = 60_000

export class GitHubIdentity implements Identity {
  private admin: { value: boolean; at: number } | null = null
  private adminRevision = 0
  private verifiedRepoId?: number

  get repositoryId() { return this.verifiedRepoId }
  private metadata: { at: number; repo: GitHubRepoInfo } | null = null
  private user: Promise<Member> | null = null
  private adminCheck?: Promise<GitHubIdentity['metadata']>

  constructor(
    private readonly client: GitHubClient,
    private readonly owner: string,
    private readonly repo: string,
    private readonly now: () => number = Date.now,
  ) {}

  private get base() {
    return `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}`
  }

  async verifyWorkspace(fresh = false): Promise<void> {
    await this.repoInfo(fresh)
  }

  private async repoInfo(refresh = false): Promise<GitHubRepoInfo> {
    if (!refresh && this.metadata && this.now() - this.metadata.at < ADMIN_TTL_MS) return this.metadata.repo
    const repo = await this.client.getConditional<GitHubRepoInfo>(this.base)
    if (repo.private !== true) throw new StorageError('publicRepo')
    this.verifiedRepoId ??= repo.id
    this.metadata = { at: this.now(), repo }
    return repo
  }

  peekMetadata() { return this.metadata }

  refreshAdminMetadata() {
    if (this.adminCheck) return this.adminCheck
    const pending = this.checkAdminMetadata()
    this.adminCheck = pending
    void pending.then(() => { this.adminCheck = undefined }, () => { this.adminCheck = undefined })
    return pending
  }

  private async checkAdminMetadata() {
    const revision = ++this.adminRevision
    try {
      const [{ login }, repo] = await Promise.all([this.getCurrentUser(), this.repoInfo(true)])
      if (revision !== this.adminRevision || !isAdminOf(login, repo.permissions, undefined, repo.owner)) {
        throw new StorageError('forbidden')
      }
      this.admin = { at: this.now(), value: true }
      return this.metadata
    } catch (error) {
      if (revision === this.adminRevision && (isStorageError(error, 'forbidden') || isStorageError(error, 'notFound') ||
          isStorageError(error, 'auth') || isStorageError(error, 'publicRepo'))) {
        this.metadata = null
        this.admin = { at: this.now(), value: false }
        this.adminRevision += 1
      }
      throw error
    }
  }

  getCurrentUser(): Promise<Member> {
    if (!this.user) {
      const request = this.client.get<GitHubUser>('/user').then((user) => ({
        login: user.login, avatarUrl: user.avatar_url, ...(user.name ? { name: user.name } : {}),
      }))
      this.user = request
      void request.catch(() => { this.user = null })
    }
    return this.user
  }

  async listCollaborators({ all = false, writable = false, fresh = false }: Parameters<Identity['listCollaborators']>[0] = {}): Promise<Collaborator[] | null> {
    try {
      const collaborators: Collaborator[] = []
      for (let page = 1; ; page += 1) {
        const path = `${this.base}/collaborators?per_page=100${page === 1 ? '' : `&page=${page}`}`
        const users = fresh
          ? await this.client.request<GitHubCollaborator[]>('GET', path)
          : await this.client.getConditional<GitHubCollaborator[]>(path)
        for (const user of users) {
          if (writable && user.permissions?.push !== true) continue
          collaborators.push({
            login: user.login,
            avatarUrl: user.avatar_url,
            ...(user.name ? { name: user.name } : {}),
            admin: isAdminOf(user.login, user.permissions, user.role_name),
          })
        }
        if (!all || users.length < 100) return collaborators
      }
    } catch (e) {
      if (isStorageError(e, 'forbidden') || isStorageError(e, 'notFound')) return null
      throw e
    }
  }

  async isAdmin(fresh = false): Promise<boolean> {
    if (fresh) {
      await this.refreshAdminMetadata()
      return true
    }
    if (this.admin && this.now() - this.admin.at < ADMIN_TTL_MS) return this.admin.value
    const revision = this.adminRevision
    const [{ login }, repo] = await Promise.all([
      this.getCurrentUser(),
      this.repoInfo(),
    ])
    if (revision !== this.adminRevision) return this.admin?.value ?? false
    const value = isAdminOf(login, repo.permissions, undefined, repo.owner)
    this.admin = { value, at: this.now() }
    return value
  }
}

interface GitHubCollaborator extends GitHubUser {
  permissions?: GitHubRepoInfo['permissions']
  role_name?: string
}

/**
 * Owner = admin permission on the repository. The account owning a personal repository is
 * always its admin, which also covers responses that omit the permissions object.
 */
function isAdminOf(
  login: string,
  permissions?: GitHubRepoInfo['permissions'],
  roleName?: string,
  owner?: GitHubAccount,
): boolean {
  if (typeof permissions?.admin === 'boolean') return permissions.admin
  return roleName === 'admin' || (owner?.type === 'User' && typeof owner.login === 'string' &&
    owner.login.toLowerCase() === login.toLowerCase())
}

export interface GitHubCredentials {
  token: string
  /** "owner/name" */
  repo: string
}

export function parseRepo(full: string): { owner: string; repo: string } | null {
  const m = /^\s*([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\s*$/.exec(full)
  return m ? { owner: m[1]!, repo: m[2]! } : null
}

/**
 * Why a repository can't be reached with a valid token, found by looking up the owner account:
 * - `ownerNotFound`: no account with that name (typo)
 * - `orgRepoNotAccessible`: organization repo (invitation, write access, token owner or approval)
 * - `ownRepoNotAccessible`: the token user's own account (repo name or token repo selection)
 * - `personalRepoNotAccessible`: another person's account (collaborator invitation; fine-grained
 *   tokens can't reach it at all)
 * - `repoNotFound`: the owner lookup failed too
 */
export type RepoAccessError =
  | 'ownerNotFound'
  | 'orgRepoNotAccessible'
  | 'ownRepoNotAccessible'
  | 'personalRepoNotAccessible'
  | 'repoNotFound'

/**
 * - `appNotInstalled`: with a Workaddict app token, the repository is invisible, because the app
 *   is not installed for it or the user has no access yet (design D5)
 * - `loginFailed`: "Sign in with GitHub" failed before a token existed (login helper, state
 *   check); never returned by `checkLogin`
 */
export type LoginError =
  | 'badRepoFormat'
  | 'invalidToken'
  | RepoAccessError
  | 'appNotInstalled'
  | 'loginFailed'
  | 'noPushAccess'
  | 'publicRepo'
  | 'offline'
  | 'rateLimit'
  | 'unknown'

export type LoginCheck =
  | {
      ok: true
      user: Member
      repo: GitHubRepoInfo
      ownerType?: GitHubOwnerType
      scopes: string[] | null
    }
  | {
      ok: false
      error: LoginError
      resetAt?: Date
      /** The token's user, once the token was accepted. */
      user?: Member
      /** The repository owner's account type, when known. */
      ownerType?: GitHubOwnerType
    }

function ownerTypeOf(account: GitHubAccount | undefined): GitHubOwnerType | undefined {
  return account?.type === 'Organization' || account?.type === 'User' ? account.type : undefined
}

/** Looks up the owner of a repository the token can't reach, to tell the user why. */
async function diagnoseRepoAccess(
  client: GitHubClient,
  owner: string,
  login: string,
): Promise<{ error: RepoAccessError; ownerType?: GitHubOwnerType }> {
  try {
    const account = await client.get<GitHubAccount>(`/users/${encodeURIComponent(owner)}`)
    const ownerType = ownerTypeOf(account)
    if (ownerType === 'Organization') return { error: 'orgRepoNotAccessible', ownerType }
    if (ownerType === 'User') {
      const own = account.login.toLowerCase() === login.toLowerCase()
      return { error: own ? 'ownRepoNotAccessible' : 'personalRepoNotAccessible', ownerType }
    }
  } catch (e) {
    if (isStorageError(e, 'notFound')) return { error: 'ownerNotFound' }
  }
  return { error: 'repoNotFound' }
}

/** User tokens of the Workaddict GitHub App ("Sign in with GitHub"). */
const isAppToken = (token: string) => token.trim().startsWith('ghu_')

/** Validates a token and repository before logging in. */
export async function checkLogin(
  creds: GitHubCredentials,
  fetchFn?: typeof fetch,
): Promise<LoginCheck> {
  const parsed = parseRepo(creds.repo)
  if (!parsed) return { ok: false, error: 'badRepoFormat' }
  const client = new GitHubClient({ token: creds.token.trim(), fetchFn })
  try {
    const u = await client.get<GitHubUser>('/user')
    const user = { login: u.login, avatarUrl: u.avatar_url }
    let repo: GitHubRepoInfo
    try {
      repo = await client.get<GitHubRepoInfo>(
        `/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`,
      )
    } catch (e) {
      if (isStorageError(e, 'notFound') || isStorageError(e, 'forbidden')) {
        const found = await diagnoseRepoAccess(client, parsed.owner, u.login)
        // An app token cannot tell a missing installation from missing access (design D5).
        if (isAppToken(creds.token) && found.error !== 'ownerNotFound') {
          return { ok: false, user, error: 'appNotInstalled', ownerType: found.ownerType }
        }
        return { ok: false, user, ...found }
      }
      throw e
    }
    const ownerType = ownerTypeOf(repo.owner)
    if (repo.private !== true) return { ok: false, error: 'publicRepo', user, ownerType }
    if (!repo.permissions?.push) return { ok: false, error: 'noPushAccess', user, ownerType }
    return { ok: true, user, repo, ownerType, scopes: client.scopes }
  } catch (e) {
    if (e instanceof StorageError) {
      if (e.kind === 'auth') return { ok: false, error: 'invalidToken' }
      if (e.kind === 'offline' || e.kind === 'network') return { ok: false, error: 'offline' }
      if (e.kind === 'rateLimit') return { ok: false, error: 'rateLimit', resetAt: e.resetAt }
    }
    return { ok: false, error: 'unknown' }
  }
}

export interface CreateGitHubAdapterOptions {
  token: string
  owner: string
  repo: string
  branch: string
  requireExistingBranch?: boolean
  fetchFn?: typeof fetch
  cache?: BlobCache
  treeTtlMs?: number
  maxConcurrentReads?: number
  sleep?: (ms: number) => Promise<void>
}

const apiUsageByAdapter = new WeakMap<StorageAdapter, GitHubApiUsage>()
const diagnosticsByAdapter = new WeakMap<StorageAdapter, { client: GitHubClient; identity: GitHubIdentity; cache: BlobCache }>()

export function getGitHubApiUsage(adapter: StorageAdapter): GitHubApiUsage | undefined {
  return apiUsageByAdapter.get(adapter)
}

export function getGitHubTransportMetrics(adapter: StorageAdapter) {
  const state = diagnosticsByAdapter.get(adapter)
  return state ? { requests: state.client.usage.requestCount(), cache: state.cache.diagnostics?.() } : undefined
}

export function getCachedWorkspaceMeasurement(adapter: StorageAdapter) {
  const metadata = diagnosticsByAdapter.get(adapter)?.identity.peekMetadata()
  return metadata ? repositoryMeasurement(metadata.repo, metadata.at) : null
}

export function hasValidatedPrivateHistoryAccess(adapter: StorageAdapter) {
  const repo = diagnosticsByAdapter.get(adapter)?.identity.peekMetadata()?.repo
  return repo?.private === true && (repo.permissions?.pull === true || repo.permissions?.push === true || repo.permissions?.admin === true)
}

export async function refreshRepositoryMeasurements(adapter: StorageAdapter) {
  const state = diagnosticsByAdapter.get(adapter)
  if (!state) throw new StorageError('forbidden')
  const workspace = await state.identity.refreshAdminMetadata()
  const source = await state.client.getConditional<GitHubRepoInfo>('/repos/arne753/workaddict-study')
    .then((repo) => repositoryMeasurement(repo, Date.now()), () => null)
  return { workspace: workspace ? repositoryMeasurement(workspace.repo, workspace.at) : null, source }
}

export function createGitHubAdapter(opts: CreateGitHubAdapterOptions): RepoAdapter {
  const client = new GitHubClient({ token: opts.token, fetchFn: opts.fetchFn })
  const cache = opts.cache ?? createBlobCache({ persist: false })
  const store = new GitHubFileStore({
    client,
    owner: opts.owner,
    repo: opts.repo,
    branch: opts.branch,
    requireExistingBranch: opts.requireExistingBranch,
    cache,
    treeTtlMs: opts.treeTtlMs,
    maxConcurrentReads: opts.maxConcurrentReads,
    sleep: opts.sleep,
  })
  const identity = new GitHubIdentity(client, opts.owner, opts.repo)
  const adapter = new RepoAdapter(store, identity, {
    wrappedWorkspaceId: () => JSON.stringify([
      identity.repositoryId ?? (opts.owner + '/' + opts.repo).toLowerCase(), opts.branch,
    ]),
  })
  apiUsageByAdapter.set(adapter, client.usage)
  diagnosticsByAdapter.set(adapter, { client, identity, cache })
  return adapter
}
