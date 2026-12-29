export interface Statement {
  bind(...parameters: (string | number | null)[]): Statement
  first<Row>(): Promise<Row | null>
  all<Row>(): Promise<{ results: Row[] }>
  run(): Promise<unknown>
}

export interface Env {
  DB: { prepare(sql: string): Statement }
  READ_LIMIT?: { limit(input: { key: string }): Promise<{ success: boolean }> }
  INGRESS?: { limit(input: { key: string }): Promise<{ success: boolean }> }
}

export type Account = { id: string; login: string }
export type Member = { workspace: string; login: string } & (
  { hash: string } | { expiresAt: number; accounts: readonly Account[]; studyFence?: boolean }
)
type Message = {
  id: string; sender: string; recipient: string; body: string
  sentAt: number; expiresAt: number; replyTo: string | null
}

const retention = 7 * 24 * 60 * 60 * 1000
const retryWindow = 15 * 60 * 1000
export const loginPattern = /^[a-z0-9][a-z0-9-]{0,38}$/
const githubPeerPattern = new RegExp(loginPattern.source, 'i')
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export const api = '/api/messages'
const payloadLimit = 16_384
const clock = `WITH time(now) AS (SELECT COALESCE(?, CAST(unixepoch('subsec') * 1000 AS INTEGER)))`
const instant = '(SELECT now FROM time)'
const actor = 'EXISTS (SELECT 1 FROM members WHERE workspace = ? AND login = ? AND key_hash = ? AND enabled = 1)'
const eligible = 'EXISTS (SELECT 1 FROM members WHERE workspace = ? AND login = ? AND enabled = 1)'

function authorization(member: Member, peer: string) {
  if ('accounts' in member && member.studyFence) {
    return {
      actor: `? > ${instant} AND EXISTS (SELECT 1 FROM control WHERE singleton=1 AND phase='live')
        AND EXISTS (SELECT 1 FROM people WHERE account=? AND enabled=1)`,
      eligible: 'EXISTS (SELECT 1 FROM people WHERE account=? AND enabled=1)',
      actorArgs: [member.expiresAt, member.login], peerArgs: [peer],
    }
  }
  return 'hash' in member
    ? { actor, eligible, actorArgs: [member.workspace, member.login, member.hash], peerArgs: [member.workspace, peer] }
    : { actor: `? > ${instant}`, eligible: '1', actorArgs: [member.expiresAt], peerArgs: [] }
}

function publicLogin(member: Member, id: string) {
  return 'accounts' in member ? member.accounts.find((account) => account.id === id)?.login ?? '' : id
}

function publicMessage<T extends Message>(member: Member, message: T): T {
  return { ...message, sender: publicLogin(member, message.sender), recipient: publicLogin(member, message.recipient) }
}

export function json(status: number, data: unknown) {
  return Response.json(data, { status, headers: {
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    ...(status === 429 ? { 'Retry-After': '60' } : {}),
  } })
}

export function reject(status: number, error: string) {
  return json(status, { error })
}

async function allow(db: Env['DB'], member: Member, bucket: string, limit: number, now: number) {
  const minute = Math.floor(now / 60_000)
  return db.prepare(`INSERT INTO rate_limits (workspace, login, bucket, minute, used)
    VALUES (?, ?, ?, ?, 1)
    ON CONFLICT (workspace, login, bucket) DO UPDATE SET
      used = CASE WHEN rate_limits.minute = excluded.minute THEN used + 1 ELSE 1 END,
      minute = excluded.minute
    WHERE rate_limits.minute < excluded.minute OR
      (rate_limits.minute = excluded.minute AND rate_limits.used < ?)
    RETURNING used`).bind(member.workspace, member.login, bucket, minute, limit).first()
}

export async function input(request: Request, maxBytes = payloadLimit): Promise<Record<string, unknown> | null> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') ?? '')) return null
  const reader = request.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let length = 0
  let text = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxBytes) {
        await reader.cancel()
        throw new RangeError('payload_limit')
      }
      text += decoder.decode(value, { stream: true })
    }
    const data: unknown = JSON.parse(text + decoder.decode())
    return data !== null && typeof data === 'object' && !Array.isArray(data)
      ? data as Record<string, unknown> : null
  } catch (error) {
    if (error instanceof RangeError && error.message === 'payload_limit') throw error
    return null
  }
}

const selectMessage = `SELECT msg.id, msg.sender, msg.recipient, msg.body,
  msg.sent_at AS sentAt, msg.expires_at AS expiresAt,
  (SELECT parent.id FROM messages parent WHERE parent.workspace = msg.workspace
    AND parent.id = msg.reply_to AND parent.expires_at > ${instant}) AS replyTo`

async function inbox(db: Env['DB'], member: Member, testClock: number | null) {
  const { workspace, login } = member
  if ('accounts' in member) {
    const unread = await db.prepare(`${clock} SELECT sender, COUNT(*) AS total FROM messages
      WHERE workspace = ? AND recipient = ? AND read_at IS NULL AND expires_at > ${instant} AND ? > ${instant}
      GROUP BY sender`).bind(testClock, workspace, login, member.expiresAt).all<{ sender: string; total: number }>()
    if (member.expiresAt <= (testClock ?? Date.now())) return reject(401, 'not_authenticated')
    const counts = new Map(unread.results.map(({ sender, total }) => [sender, total]))
    return json(200, { login: publicLogin(member, login), peers: member.accounts.filter(({ id }) => id !== login)
      .map((account) => ({ login: account.login, unread: counts.get(account.id) ?? 0 })) })
  }
  const peers = await db.prepare(`${clock} SELECT peer.login, COALESCE(unread.total, 0) as unread FROM members peer
    LEFT JOIN (SELECT sender, COUNT(*) AS total FROM messages
      WHERE workspace = ? AND recipient = ? AND read_at IS NULL AND expires_at > ${instant} GROUP BY sender) unread
      ON unread.sender = peer.login
    WHERE peer.workspace = ? AND peer.login <> ? AND peer.enabled = 1 AND ${actor} ORDER BY peer.login`)
    .bind(testClock, workspace, login, workspace, login, workspace, login, member.hash).all<{ login: string; unread: number }>()
  return json(200, { login, peers: peers.results })
}

async function send(db: Env['DB'], member: Member, peer: string,
  body: Record<string, unknown>, now: number, testClock: number | null) {
  const { workspace, login } = member
  const fence = authorization(member, peer)
  const { id, attemptedAt } = body
  const replyTo = body.replyTo ?? null
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (typeof id !== 'string' || !idPattern.test(id) || !text || text.includes('\0') ||
      typeof attemptedAt !== 'number' || !Number.isSafeInteger(attemptedAt) ||
      attemptedAt < now - retryWindow || attemptedAt > now + retryWindow ||
      (replyTo !== null && (typeof replyTo !== 'string' || !idPattern.test(replyTo))) ||
      Object.keys(body).some((key) => !['peer', 'id', 'text', 'replyTo', 'attemptedAt'].includes(key))) {
    return reject(400, 'invalid_message')
  }

  await db.prepare(`${clock} INSERT INTO messages (workspace, id, sender, recipient, body, sent_at, expires_at, reply_to)
    SELECT ?, ?, ?, ?, ?, ${instant}, ${instant} + ?, ?
    WHERE ${fence.actor} AND ${fence.eligible} AND (? IS NULL OR EXISTS (SELECT 1 FROM messages parent WHERE parent.workspace = ? AND parent.id = ?
      AND parent.expires_at > ${instant} AND ((parent.sender = ? AND parent.recipient = ?) OR
        (parent.sender = ? AND parent.recipient = ?))))
    ON CONFLICT (workspace, id) DO NOTHING`)
    .bind(testClock, workspace, id, login, peer, text, retention, replyTo, ...fence.actorArgs, ...fence.peerArgs,
      replyTo, workspace, replyTo, login, peer, peer, login).run()

  const saved = await db.prepare(`${clock} ${selectMessage} FROM messages msg
    WHERE msg.workspace = ? AND msg.id = ? AND msg.sender = ? AND msg.recipient = ? AND msg.body = ?
      AND msg.reply_to IS ? AND msg.expires_at > ${instant} AND ${fence.actor} AND ${fence.eligible}`)
    .bind(testClock, workspace, id, login, peer, text, replyTo, ...fence.actorArgs, ...fence.peerArgs).first<Message>()
  if ('expiresAt' in member && member.expiresAt <= (testClock ?? Date.now())) return reject(401, 'not_authenticated')
  return saved ? json(200, publicMessage(member, saved)) : reject(409, 'message_not_saved')
}

async function markRead(db: Env['DB'], member: Member, peer: string,
  body: Record<string, unknown>, testClock: number | null) {
  const { workspace, login } = member
  const fence = authorization(member, peer)
  const ids = body.ids
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
      ids.some((id: unknown) => typeof id !== 'string' || !idPattern.test(id))) return reject(400, 'invalid_message')
  await db.prepare(`${clock} UPDATE messages SET read_at = ${instant}
    WHERE workspace = ? AND sender = ? AND recipient = ? AND read_at IS NULL AND expires_at > ${instant}
      AND id IN (SELECT value FROM json_each(?)) AND ${fence.actor} AND ${fence.eligible}`)
    .bind(testClock, workspace, peer, login, JSON.stringify(ids), ...fence.actorArgs, ...fence.peerArgs).run()
  return json(200, { ok: true })
}

async function route(request: Request, { DB: db, INGRESS, READ_LIMIT }: Env, authenticate: () => Promise<Member | null>, testClock: number | null) {
  const url = new URL(request.url)
  const path = url.pathname
  const reading = request.method === 'GET'
  const sending = request.method === 'POST' && path === `${api}/thread`
  const marking = request.method === 'POST' && path === `${api}/read`
  if (!(reading && (path === `${api}/inbox` || path === `${api}/thread`)) && !sending && !marking) {
    return reject(404, 'not_found')
  }
  if (INGRESS && !(await INGRESS.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'unknown' })).success) {
    return reject(429, 'slow_down')
  }
  const member = await authenticate()
  if (!member) return reject(401, 'not_authenticated')
  const now = testClock ?? Date.now()
  const allowed = reading && READ_LIMIT
    ? (await READ_LIMIT.limit({ key: JSON.stringify([member.workspace, member.login]) })).success
    : await allow(db, member, sending ? 'send' : 'inbox', sending ? 12 : 60, now)
  if (!allowed) {
    return reject(429, 'slow_down')
  }
  if (path === `${api}/inbox`) return inbox(db, member, testClock)
  const body = reading ? null : await input(request).catch((error: unknown) => {
    if (error instanceof RangeError && error.message === 'payload_limit') return 'too_large' as const
    throw error
  })
  if (body === 'too_large') return reject(413, 'payload_too_large')
  if (!reading && !body) return reject(400, 'invalid_message')
  const requestedPeer = reading ? url.searchParams.get('peer') : body?.peer
  const peerPattern = 'accounts' in member ? githubPeerPattern : loginPattern
  if (typeof requestedPeer !== 'string' || !peerPattern.test(requestedPeer)) {
    return reject(400, 'invalid_peer')
  }
  const peerLogin = requestedPeer.toLowerCase()
  if (peerLogin === publicLogin(member, member.login)) return reject(400, 'invalid_peer')
  const { workspace, login } = member
  const peer = 'accounts' in member ? member.accounts.find((account) => account.login === peerLogin)?.id : peerLogin
  if (!peer || ('hash' in member && !await db.prepare('SELECT 1 FROM members WHERE workspace = ? AND login = ? AND enabled = 1')
    .bind(workspace, peer).first())) return reject(404, 'not_found')
  if (body) return sending ? send(db, member, peer, body, testClock ?? Date.now(), testClock) : markRead(db, member, peer, body, testClock)
  const fence = authorization(member, peer)
  const thread = await db.prepare(`${clock} ${selectMessage},
    (msg.recipient = ? AND msg.read_at IS NULL) AS unread FROM messages msg
    WHERE msg.workspace = ? AND msg.expires_at > ${instant} AND ${fence.actor} AND ${fence.eligible} AND
      ((msg.sender = ? AND msg.recipient = ?) OR (msg.sender = ? AND msg.recipient = ?))
    ORDER BY msg.sent_at DESC, msg.id DESC LIMIT 100`)
    .bind(testClock, login, workspace, ...fence.actorArgs, ...fence.peerArgs, login, peer, peer, login)
    .all<Message & { unread: number }>()
  const nowAfterRead = testClock ?? Date.now()
  if ('expiresAt' in member && member.expiresAt <= nowAfterRead) return reject(401, 'not_authenticated')
  const messages = thread.results.reverse().filter((message) => message.expiresAt > nowAfterRead).map((message) => publicMessage(member, message))
  return json(200, { messages })
}

export async function handleMessages(request: Request, env: Env, authenticate: () => Promise<Member | null>, clockForTest: number | null = null) {
  try {
    return await route(request, env, authenticate, clockForTest)
  } catch {
    return reject(503, 'unavailable')
  }
}

export async function cleanup(env: Env, now: number) {
  await env.DB.prepare('DELETE FROM messages WHERE expires_at <= ?').bind(now).run()
  await env.DB.prepare('DELETE FROM rate_limits WHERE minute < ?').bind(Math.floor(now / 60_000) - 60).run()
}
