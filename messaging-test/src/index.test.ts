// @vitest-environment node
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, handle, type Env, type Statement } from './index'

const start = Date.UTC(2026, 11, 14, 14)
const week = 7 * 86_400_000
const syntheticKey = (digit: string) => `wdm_test_${digit.repeat(64)}`
const keys = { sam: syntheticKey('1'), kim: syntheticKey('2'), alex: syntheticKey('3'), other: syntheticKey('4'), outsider: syntheticKey('5') }

let sqlite: DatabaseSync
let env: Env
let onExecute: (sql: string) => void

function prepare(sql: string, values: (string | number | null)[] = []): Statement {
  return {
    bind: (...params) => prepare(sql, params),
    first: async <Row>() => { onExecute(sql); return (sqlite.prepare(sql).get(...values) ?? null) as Row | null },
    all: async <Row>() => { onExecute(sql); return { results: sqlite.prepare(sql).all(...values) as Row[] } },
    run: async () => { onExecute(sql); return sqlite.prepare(sql).run(...values) },
  }
}

function request(path: string, key?: string, data?: unknown, time: number | null = start, headers = {}) {
  return handle(new Request(`https://test.example/api/messages/${path}`, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json', ...headers },
    body: data === undefined ? undefined : JSON.stringify(data),
  }), env, time)
}

const attempt = (peer: string, text = 'Can we compare practice questions?', attemptedAt = start) =>
  ({ id: randomUUID(), peer, text, attemptedAt })

beforeEach(() => {
  sqlite = new DatabaseSync(':memory:')
  sqlite.exec(readFileSync(new URL('../migrations/0001_messages.sql', import.meta.url), 'utf8'))
  sqlite.exec(readFileSync(new URL('../migrations/0002_long_messages.sql', import.meta.url), 'utf8'))
  for (const [workspace, login, key] of [
    ['synthetic-study', 'sam', keys.sam], ['synthetic-study', 'kim', keys.kim], ['synthetic-study', 'alex', keys.alex],
    ['elsewhere', 'sam', keys.other], ['elsewhere', 'riley', keys.outsider],
  ] as const) {
    sqlite.prepare('INSERT INTO members (workspace, login, key_hash) VALUES (?, ?, ?)')
      .run(workspace, login, createHash('sha256').update(key).digest('hex'))
  }
  onExecute = () => undefined
  env = { DB: { prepare } }
})

afterEach(() => sqlite.close())

describe('isolated message API on SQLite', () => {
  it('migrates existing message IDs, tenant, reply links and receipt timestamps unchanged', () => {
    const previous = new DatabaseSync(':memory:')
    try {
      previous.exec(readFileSync(new URL('../migrations/0001_messages.sql', import.meta.url), 'utf8'))
      previous.exec(`INSERT INTO members (workspace, login, key_hash) VALUES ('study', 'sam', 'a'), ('study', 'kim', 'b');
        INSERT INTO messages VALUES ('study', 'parent', 'sam', 'kim', 'Note', 10, 100, NULL, 11),
          ('study', 'child', 'kim', 'sam', 'Reply', 12, 102, 'parent', NULL);`)
      const read = () => previous.prepare('SELECT * FROM messages ORDER BY sent_at').all()
      const stored = read()
      previous.exec(readFileSync(new URL('../migrations/0002_long_messages.sql', import.meta.url), 'utf8'))
      expect(read()).toEqual(stored)
      expect(previous.prepare('PRAGMA foreign_key_check').all()).toEqual([])
      previous.exec("DELETE FROM messages WHERE id = 'parent'")
      expect(read()).toMatchObject([{ id: 'child', reply_to: null }])
    } finally { previous.close() }
  })

  it('authenticates bearer keys only and rejects cross-origin requests', async () => {
    expect((await request('inbox')).status).toBe(401)
    expect((await request('inbox', syntheticKey('0'))).status).toBe(401)
    expect((await request('thread', keys.sam, { ...attempt('kim'), sender: 'alex', role: 'admin' })).status).toBe(400)
    expect((await request('inbox', keys.sam, undefined, start, { Origin: 'https://other.example' })).status).toBe(403)
    expect((await request('thread', keys.sam, attempt('sam'))).status).toBe(400)
    expect((await request('thread', keys.sam, attempt('kim', 'é'.repeat(9000)))).status).toBe(413)
    const inbox = await request('inbox?login=alex&workspace=elsewhere', keys.sam)
    expect(inbox.headers.get('Cache-Control')).toBe('no-store')
    expect(inbox.headers.has('Access-Control-Allow-Origin')).toBe(false)
    expect(await inbox.json()).toEqual({ login: 'sam', dashboardRoster: 'study-demo', peers: [{ login: 'alex', unread: 0 }, { login: 'kim', unread: 0 }] })
    expect(await (await request('inbox?workspace=synthetic-study', keys.other)).json())
      .toEqual({ login: 'sam', peers: [{ login: 'riley', unread: 0 }] })
  })

  it('delivers once on retry, isolates workspaces and never exposes other participants’ history', async () => {
    const message = attempt('kim', 'Quick note from Sam\n\n' + 'Long synthetic paragraph. '.repeat(220).trimEnd())
    const first = await request('thread', keys.sam, message)
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ id: message.id, body: message.text, sender: 'sam', recipient: 'kim' })
    expect((await request('thread', keys.sam, message)).status).toBe(200)
    expect((await request('thread', keys.sam, { ...message, replyTo: randomUUID() })).status).toBe(409)
    expect((await request('thread', keys.sam, { ...message, text: 'Different text' })).status).toBe(409)
    expect((await request('thread', keys.other, attempt('kim'))).status).toBe(404)
    expect((await request('thread?peer=riley', keys.sam)).status).toBe(404)
    expect(await (await request('thread?peer=sam&workspace=study', keys.outsider)).json()).toEqual({ messages: [] })
    expect(await (await request('thread?peer=sam', keys.alex)).json()).toEqual({ messages: [] })
    expect(await (await request('thread?peer=sam', keys.kim)).json()).toMatchObject({ messages: [{ id: message.id, unread: 1 }] })
  })

  it('allows only the recipient to acknowledge delivered IDs without clearing concurrent deliveries', async () => {
    const first = attempt('kim')
    await request('thread', keys.sam, first)
    await request('read', keys.sam, { peer: 'kim', ids: [first.id] })
    await request('read', keys.alex, { peer: 'sam', ids: [first.id] })
    expect(await (await request('inbox', keys.kim)).json()).toMatchObject({ peers: [{ login: 'alex', unread: 0 }, { login: 'sam', unread: 1 }] })
    const later = attempt('kim', 'A concurrent arrival')
    await request('thread', keys.sam, later)
    await request('read', keys.kim, { peer: 'sam', ids: [first.id] })
    expect(await (await request('inbox', keys.kim)).json()).toMatchObject({ peers: [{ login: 'alex', unread: 0 }, { login: 'sam', unread: 1 }] })
    const ownView = await (await request('thread?peer=kim', keys.sam)).json() as { messages: { unread: number }[] }
    expect(ownView.messages.map((message) => message.unread)).toEqual([0, 0])
    await request('read', keys.kim, { peer: 'sam', ids: [later.id] })
    expect(await (await request('inbox', keys.kim)).json()).toMatchObject({ peers: [{ login: 'alex', unread: 0 }, { login: 'sam', unread: 0 }] })
  })

  it('hides expired messages and parent metadata at the cutoff before physical deletion', async () => {
    const parent = attempt('kim')
    await request('thread', keys.sam, parent)
    const reply = { ...attempt('sam', 'Yes!', start + 1000), replyTo: parent.id }
    expect((await request('thread', keys.kim, reply, start + 1000)).status).toBe(200)
    expect((await request('thread', keys.alex, { ...attempt('sam'), replyTo: parent.id })).status).toBe(409)
    expect(await (await request('thread?peer=kim', keys.sam, undefined, start + week)).json())
      .toMatchObject({ messages: [{ id: reply.id, replyTo: null }] })
    expect(await (await request('inbox', keys.kim, undefined, start + week)).json())
      .toMatchObject({ peers: [{ login: 'alex', unread: 0 }, { login: 'sam', unread: 0 }] })
    expect((await request('thread', keys.kim, { ...attempt('sam', 'Expired target', start + week), replyTo: parent.id }, start + week)).status).toBe(409)
    await cleanup(env, start + week)
    expect(sqlite.prepare('SELECT id, reply_to FROM messages').all()).toEqual([{ id: reply.id, reply_to: null }])
    expect((await request('thread', keys.sam, parent, start + week)).status).toBe(400)
    await cleanup(env, start + week + 1000)
    expect(sqlite.prepare('SELECT id FROM messages').all()).toEqual([])
  })

  it('checks access again in the data statement when a credential rotates in flight', async () => {
    await request('thread', keys.sam, attempt('kim'))
    onExecute = (sql) => {
      if (sql.includes('ORDER BY msg.sent_at')) sqlite.exec("UPDATE members SET key_hash = 'rotated' WHERE login = 'kim'")
    }
    expect(await (await request('thread?peer=sam', keys.kim)).json()).toEqual({ messages: [] })
    expect((await request('inbox', keys.kim)).status).toBe(401)
    sqlite.exec("UPDATE members SET enabled = 0 WHERE login = 'kim'")
    expect((await request('thread?peer=kim', keys.sam)).status).toBe(404)
    expect((await request('thread', keys.sam, attempt('kim'))).status).toBe(404)
  })

  it('uses the database clock with no override and caps authenticated and edge requests', async () => {
    const current = Date.now()
    const message = await request('thread', keys.sam, attempt('kim', 'Database clock', current), null)
    expect(message.status).toBe(200)
    const sent = await message.json() as { sentAt: number; expiresAt: number }
    expect(sent.sentAt).toBeGreaterThanOrEqual(current)
    expect(sent.expiresAt - sent.sentAt).toBe(week)
    for (let index = 0; index < 12; index += 1) expect((await request('thread', keys.sam, attempt('kim'))).status).toBe(429)
    const later = current + 120_000
    for (let index = 0; index < 12; index += 1) {
      expect((await request('thread', keys.sam, attempt('kim', 'Test quota', later), later)).status).toBe(200)
    }
    expect((await request('thread', keys.sam, attempt('kim', 'Over quota', later), later)).status).toBe(429)
    env.INGRESS = { limit: async () => ({ success: false }) }
    expect((await request('inbox', syntheticKey('0'))).status).toBe(429)
  })
})
