import { api, cleanup, handleMessages, json, reject, type Env, type Member } from '../../messaging-core'

export { cleanup, type Env, type Statement } from '../../messaging-core'

async function authenticate(request: Request, db: Env['DB']): Promise<Member | null> {
  const key = request.headers.get('Authorization')?.match(/^Bearer (wdm_test_[0-9a-f]{64})$/)?.[1]
  if (!key) return null
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  const hash = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
  const member = await db.prepare('SELECT workspace, login FROM members WHERE key_hash = ? AND enabled = 1')
    .bind(hash).first<{ workspace: string; login: string }>()
  return member ? { ...member, hash } : null
}

export async function handle(request: Request, env: Env, clockForTest: number | null = null) {
  const url = new URL(request.url)
  const origin = request.headers.get('Origin')
  if (origin && origin !== url.origin) return reject(403, 'forbidden')
  let bindDashboard = false
  const response = await handleMessages(request, env, async () => {
    const member = await authenticate(request, env.DB)
    bindDashboard = member?.workspace === 'synthetic-study'
    return member
  }, clockForTest)
  return bindDashboard && url.pathname === `${api}/inbox` && response.ok
    ? json(200, { ...await response.json(), dashboardRoster: 'study-demo' }) : response
}

export default {
  fetch: (request: Request, env: Env) => handle(request, env),
  scheduled: (event: { scheduledTime: number }, env: Env) => cleanup(env, event.scheduledTime),
}
