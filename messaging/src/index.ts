import { api, cleanup, handleMessages, input, json, reject, type Env as DataEnv } from '../../messaging-core'
import { configuredWorkspaces, GitHubVerificationError, verifyMembership, workspaceKey } from './github'
import { issueLease, LEASE_MS, signingKey, verifyLease } from './lease'

export interface Env extends DataEnv {
  MESSAGING_ENABLED?: string
  APP_ORIGIN: string
  SERVICE_ORIGIN: string
  GITHUB_APP_SLUG: string
  WORKSPACES: string
  SESSION_SIGNING_KEY?: string
  AUTH_INGRESS?: DataEnv['INGRESS']
}

async function expectedDatabase(env: Env) {
  if (!env.SERVICE_ORIGIN) return false
  const binding = await env.DB.prepare('SELECT service_origin AS origin FROM messaging_binding WHERE singleton = 1').first<{ origin: string }>()
  return binding?.origin === env.SERVICE_ORIGIN
}

export async function cleanupService(env: Env, now: number) {
  if (await expectedDatabase(env)) await cleanup(env, now)
}

export async function handle(request: Request, env: Env, fetchFn = fetch, now = Date.now) {
  const origin = request.headers.get('Origin')
  if (!origin || origin !== env.APP_ORIGIN || !/^https:\/\/[a-z\d.-]+$/.test(origin)) return reject(403, 'forbidden')
  const cors = (response: Response) => {
    const headers = new Headers(response.headers)
    headers.set('Access-Control-Allow-Origin', origin)
    headers.set('Access-Control-Expose-Headers', 'Retry-After')
    headers.set('Vary', 'Origin')
    return new Response(response.body, { status: response.status, headers })
  }
  const url = new URL(request.url)
  if (url.origin !== env.SERVICE_ORIGIN) return cors(reject(403, 'forbidden'))
  const { pathname: path } = url
  if (!['session', 'inbox', 'read', 'thread'].some((endpoint) => path === `${api}/${endpoint}`)) return cors(reject(404, 'not_found'))
  if (request.method === 'OPTIONS') return cors(new Response(null, { status: 204, headers: {
    'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '600',
  } }))
  if (env.MESSAGING_ENABLED !== 'true' || !env.AUTH_INGRESS || !env.INGRESS) return cors(reject(503, 'unavailable'))

  try {
    const authorization = request.headers.get('Authorization')
    if (path !== `${api}/session`) {
      if (!authorization?.startsWith('Bearer study-msg-v1.')) return cors(reject(401, 'not_authenticated'))
      const workspaces = configuredWorkspaces(env.WORKSPACES)
      const key = await signingKey(env.SESSION_SIGNING_KEY)
      return cors(await handleMessages(request, env, async () => {
        const member = await verifyLease(authorization, key, env.SERVICE_ORIGIN, workspaces, now())
        if (member && !await expectedDatabase(env)) throw new Error('D1 binding mismatch')
        return member
      }))
    }
    if (request.method !== 'POST') return cors(reject(404, 'not_found'))
    const token = authorization?.match(/^Bearer (ghu_[a-zA-Z0-9]{30,250})$/)?.[1]
    if (!token) return cors(reject(401, 'not_authenticated'))
    if (!(await env.AUTH_INGRESS.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'unknown' })).success) {
      return cors(reject(429, 'slow_down'))
    }
    if (!await expectedDatabase(env)) return cors(reject(503, 'unavailable'))
    const workspaces = configuredWorkspaces(env.WORKSPACES)
    const key = await signingKey(env.SESSION_SIGNING_KEY)
    const body = await input(request, 1024).catch(() => null)
    if (!body || typeof body.repo !== 'string' || typeof body.branch !== 'string' || Object.keys(body).length !== 2) {
      return cors(reject(400, 'invalid_workspace'))
    }
    const repo = body.repo.toLowerCase()
    const workspace = workspaces.find((candidate) => candidate.repo === repo && candidate.branch === body.branch)
    if (!workspace || !env.GITHUB_APP_SLUG) return cors(reject(403, 'forbidden'))
    const started = now()
    const { identity, accounts } = await verifyMembership(workspace, env.GITHUB_APP_SLUG, token, fetchFn, request.signal)
    const expiresAt = started + LEASE_MS
    if (expiresAt <= now()) return cors(reject(503, 'unavailable'))
    const session = await issueLease(key, { audience: env.SERVICE_ORIGIN, workspace: workspaceKey(workspace), login: identity.id, accounts, expiresAt })
    return cors(json(200, { session, login: identity.login, expiresInMs: Math.max(0, expiresAt - now()) }))
  } catch (error) {
    if (error instanceof GitHubVerificationError) {
      const response = reject(error.status, error.status === 429 ? 'slow_down' : error.status === 503 ? 'unavailable' : 'forbidden')
      if (error.retryAfter) response.headers.set('Retry-After', String(error.retryAfter))
      return cors(response)
    }
    return cors(reject(503, 'unavailable'))
  }
}

export default {
  fetch: (request: Request, env: Env) => handle(request, env),
  scheduled: (event: { scheduledTime: number }, env: Env) => cleanupService(env, event.scheduledTime),
}
