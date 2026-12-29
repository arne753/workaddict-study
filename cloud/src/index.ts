import { cleanup, handleMessages, input, json as reply, reject } from '../../messaging-core'
import { StorageError } from '../../src/storage/errors'
import type { LocalSql } from './cold'
import { metered } from './meter'
import { execute } from './commands'
import { check, type DB, json } from './records'
import { Catalog, type Control, conflict, roster, Transaction } from './store'

interface Limit {
  limit(input: { key: string }): Promise<{ success: boolean }>
}
interface Env {
  DB: DB
  IDENTITY?: { verify(token: string): Promise<number | null> }
  EXPECTED_WORKSPACE?: string
  SERVICE: string
  APP: string
  MODE: 'sandbox' | 'production'
  INGRESS: Limit
  NETWORK: Limit
  LOGIN: Limit
  READ_LIMIT: Limit
  SPACE: {
    idFromName(name: string): unknown
    get(id: unknown): { fetch(request: Request): Promise<Response> }
  }
}
interface State {
  storage?: { sql: LocalSql }
  acceptWebSocket(socket: WebSocket, tags: string[]): void
  getWebSockets(tag?: string): WebSocket[]
  waitUntil(task: Promise<unknown>): void
}
type Socket = WebSocket & {
  serializeAttachment(data: number): void
  deserializeAttachment(): number
}
declare const WebSocketPair: new () => [WebSocket, Socket]

const lab = 'https://workaddict-study-d1-lab.arne753.workers.dev'
const production = 'https://workaddict-study-data.arne753.workers.dev'
function bound(c: Control, env: Env) {
  return (
    c &&
    c.phase === 'live' &&
    c.service === env.SERVICE &&
    c.app === env.APP &&
    ((env.MODE === 'sandbox' &&
      c.synthetic === 1 &&
      c.service === lab &&
      c.app === lab &&
      c.repo === 'synthetic/study' &&
      c.repo_id === 10001 &&
      c.branch === 'main') ||
      (env.MODE === 'production' &&
        env.EXPECTED_WORKSPACE === c.repo_id + ':' + c.branch &&
        c.synthetic === 0 &&
        c.service === production &&
        c.app === 'https://arne753.github.io'))
  )
}
const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('')
const sha = async (s: string) =>
  hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
const ttl = 30 * 60 * 1000
async function signIn(env: Env, control: Control, token: string) {
  let account: string
  if (control.synthetic) {
    // Public, disposable fixtures. No outbound calls or real credentials.
    const match = /^fixture-(you|sam|kim|alex)$/.exec(token)
    if (!match) return reject(401, 'auth')
    account = match[1]!
  } else {
    if (!/^ghu_[a-zA-Z0-9_]{20,250}$/.test(token)) return reject(401, 'auth')
    if (!env.IDENTITY) return reject(503, 'unavailable')
    const id = await env.IDENTITY.verify(token)
    if (!id) return reject(401, 'auth')
    account = String(id)
  }
  const person = await env.DB.prepare('SELECT login FROM people WHERE account=? AND enabled=1')
    .bind(account)
    .first<{ login: string }>()
  if (!person) return reject(403, 'notFound')
  const lease = hex(crypto.getRandomValues(new Uint8Array(32)).buffer)
  await env.DB.prepare('INSERT INTO leases VALUES(?,?,?)')
    .bind(await sha(lease), account, Date.now() + ttl)
    .run()
  return reply(200, {
    lease,
    ttl,
    login: person.login,
    repo: control.repo,
    branch: control.branch,
    id: control.repo_id,
  })
}

export class StudySpace {
  private catalog: Catalog
  private tail: Promise<unknown> = Promise.resolve()
  constructor(
    private state: State,
    private env: Env,
  ) {
    this.catalog = new Catalog(state.storage?.sql)
  }
  fetch(request: Request) {
    // Serialize a workspace's commands across awaits without holding a
    // SQLite transaction open during JavaScript or network operations.
    const meter = this.env.MODE === 'sandbox' ? metered(this.env.DB) : null
    const result = this.tail
      .then(() => this.route(request, meter?.measured ?? this.env.DB))
      .then((response) => {
        if (meter && response.status !== 101) {
          response.headers.set('X-Study-Read', String(meter.count.read))
          response.headers.set('X-Study-Written', String(meter.count.written))
        }
        return response
      })
      .catch((error: unknown) => {
        if (error instanceof StorageError)
          return reject(
            error.kind === 'conflict' ? 409 : error.kind.startsWith('forbidden') ? 403 : 400,
            error.kind,
          )
        if (error instanceof TypeError || error instanceof RangeError) return reject(400, 'invalid')
        return reject(503, 'network')
      })
    this.tail = result
    this.state.waitUntil(result)
    return result
  }
  private notify(event: string, tag?: string) {
    for (const ws of this.state.getWebSockets(tag) as Socket[]) {
      try {
        if (ws.deserializeAttachment() <= Date.now()) ws.close(1000)
        else ws.send(event)
      } catch {
        /* a reconnect always reads fresh state */
      }
    }
  }
  webSocketMessage(socket: WebSocket) {
    socket.close(1008)
  }
  webSocketClose(socket: WebSocket) {
    socket.close(1000)
  }
  webSocketError(socket: WebSocket) {
    socket.close(1011)
  }

  private async route(request: Request, db: DB): Promise<Response> {
    const path = new URL(request.url).pathname
    const control = await db.prepare('SELECT * FROM control WHERE singleton=1').first<Control>()
    if (!control || !bound(control, this.env)) return reject(503, 'unavailable')
    const authorization = request.headers.get('Authorization') ?? ''
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : ''
    if (path === '/api/session' && request.method === 'POST')
      return signIn({ ...this.env, DB: db }, control, token)
    const socket =
      path === '/api/events' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket'
    const lease = socket
      ? request.headers.get('Sec-WebSocket-Protocol')?.split(',')[1]?.trim()
      : token
    if (!lease || !/^[a-f0-9]{64}$/.test(lease)) return reject(401, 'auth')
    const digest = await sha(lease)
    const user = await db
      .prepare(
        `SELECT p.login,p.account,l.expires FROM leases l JOIN people p ON l.account=p.account
      WHERE digest=? AND enabled=1 AND expires>?`,
      )
      .bind(digest, Date.now())
      .first<{ login: string; account: string; expires: number }>()
    if (!user) return reject(401, 'auth')
    if (socket) {
      const [client, server] = new WebSocketPair()
      this.state.acceptWebSocket(server, [user.account])
      server.serializeAttachment(user.expires)
      return new Response(null, {
        status: 101,
        webSocket: client,
        headers: { 'Sec-WebSocket-Protocol': 'study-v1' },
      } as ResponseInit)
    }
    if (path === '/api/logout' && request.method === 'POST') {
      await db.prepare('DELETE FROM leases WHERE digest=?').bind(digest).run()
      return reply(200, {})
    }
    if (path.startsWith('/api/messages/')) {
      const people = await roster(db)
      const accounts = people.map((p) => ({ id: p.account, login: p.login.toLowerCase() }))
      const response = await handleMessages(
        request,
        { DB: db, READ_LIMIT: this.env.READ_LIMIT },
        async () => ({
          workspace: control.repo_id + ':' + control.branch,
          login: user.account,
          accounts,
          studyFence: true,
          expiresAt: user.expires,
        }),
      )
      if (response.ok && request.method === 'POST') {
        this.notify('messages', user.account)
        if (path === '/api/messages/thread') {
          const { recipient } = (await response.clone().json()) as { recipient?: string }
          const peer = accounts.find((a) => a.login === recipient)
          if (peer) this.notify('messages', peer.id)
        }
      }
      return response
    }
    if (request.method !== 'POST') return reject(405, 'invalid')
    const body = await input(request, 1024 * 1024)
    if (!body || body.version !== 1) return reject(400, 'invalid')
    await this.catalog.refresh(db, control.revision)
    if (path === '/api/sync') {
      const since = Number(body.since)
      if (!Number.isSafeInteger(since) || since < 0 || since > control.revision) conflict()
      const people =
        since === 0 || body.roster
          ? (await roster(db)).map(({ login, name, avatarUrl, admin }) => ({
              login,
              name,
              avatarUrl,
              admin,
            }))
          : undefined
      return reply(200, { ...this.catalog.sync(since, user.login), people })
    }
    if (path === '/api/history') {
      return reply(
        200,
        await this.catalog.page(
          db,
          body.keys as [string, string][],
          body.cursor as [string, number] | undefined,
        ),
      )
    }
    if (path !== '/api/command') return reject(404, 'invalid')
    const { operation, cmd } = body
    check(typeof operation === 'string' && /^[a-f0-9-]{36}$/.test(operation) && Array.isArray(cmd))
    if (cmd[0] === 'getWrappedTrophies') {
      if (cmd[2] !== control.revision) conflict()
      if (this.catalog.verified.has(cmd[1]))
        return reply(200, { result: null, revision: control.revision })
    }
    const fingerprint = await sha(json(cmd))
    const prior = await db
      .prepare('SELECT * FROM receipts WHERE operation=?')
      .bind(operation)
      .first<{ account: string; fingerprint: string; result: string }>()
    if (prior) {
      if (user.account !== prior.account || prior.fingerprint !== fingerprint) conflict()
      return reply(200, { result: JSON.parse(prior.result), revision: control.revision })
    }
    const people = await roster(db)
    const actor = people.find((p) => p.account === user.account)
    if (!actor) return reject(403, 'forbidden')
    const tx = new Transaction(db, this.catalog)
    const result = await execute(tx, control, actor, people, cmd as Parameters<typeof execute>[4])
    const changed = await tx.commit(actor, operation, fingerprint, result)
    if (
      cmd[0] === 'getWrappedTrophies' &&
      result &&
      !changed &&
      !(
        'confirmationPending' in Object(result) &&
        (result as { confirmationPending: boolean }).confirmationPending
      )
    ) {
      this.catalog.verified.add(cmd[1])
    }
    if (changed) {
      const paths = [...tx.pending.keys()]
      this.notify(
        paths.every((p) => p.startsWith('timers/'))
          ? 'timers'
          : paths.every((p) => /^(entries|timers)\//.test(p))
            ? 'history'
            : 'settings',
      )
    }
    return reply(200, { result, revision: control.revision + Number(changed) })
  }
}
export default {
  async fetch(request: Request, env: Env, ctx: { waitUntil(task: Promise<unknown>): void }) {
    const url = new URL(request.url)
    const origin = request.headers.get('Origin')
    // Same-origin GET requests can lack Origin. Never accept a foreign origin.
    if (
      url.origin !== env.SERVICE ||
      (origin !== env.APP && !(request.method === 'GET' && !origin && env.APP === env.SERVICE))
    )
      return reject(403, 'forbidden')
    const headers = new Headers({
      'Access-Control-Allow-Origin': env.APP,
      'Access-Control-Max-Age': '600',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Cache-Control': 'private, no-store',
      Vary: 'Origin',
      'X-Content-Type-Options': 'nosniff',
    })
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    const login = url.pathname === '/api/session'
    const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
    // Bound forged lease traffic even when every request supplies a new random digest.
    if (!(await env.NETWORK.limit({ key: ip })).success)
      return new Response(null, { status: 429, headers })
    const limiter = login ? env.LOGIN : env.INGRESS
    const credential = request.headers.get('Authorization') ?? ''
    const key = !login && /^Bearer [a-f0-9]{64}$/.test(credential) ? await sha(credential) : ip
    if (!(await limiter.limit({ key })).success) return new Response(null, { status: 429, headers })
    const task = env.SPACE.get(env.SPACE.idFromName(env.SERVICE)).fetch(request)
    if (request.method === 'POST') ctx.waitUntil(task)
    const response = await task
    if (response.status === 101) return response
    response.headers.forEach((v, k) => {
      if (k !== 'cache-control') headers.set(k, v)
    })
    return new Response(response.body, { status: response.status, headers })
  },
  async scheduled(_event: unknown, env: Env) {
    const c = await env.DB.prepare('SELECT * FROM control WHERE singleton=1').first<Control>()
    if (!c || !bound(c, env)) return
    const now = Date.now()
    await cleanup(env, now)
    await env.DB.batch(
      ['leases', 'receipts'].map((table) =>
        env.DB.prepare(`DELETE FROM ${table} WHERE expires<=?`).bind(now),
      ),
    )
  },
}
