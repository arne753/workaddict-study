import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { database, bundle, synthetic, importSql, verify, extract } from './tools.mjs'
import {
  checkMessageBinding,
  protectMirror,
  capture,
  rollbackTree,
  seal,
  open,
  parseRecord,
} from './recovery.mjs'

const { StudySpace, default: worker } = await bundle('cloud/src/index.ts')
const { identity } = await bundle('login-helper/src/identity.ts')
const snapshot = synthetic(12, 365, 1, Date.UTC(2027, 0, 12))
const sql = importSql(snapshot)
const base = snapshot.binding.service
function create(seed = sql) {
  const db = database()
  db.raw.exec(seed)
  db.raw.exec("UPDATE control SET phase='live'")
  const limit = async () => ({ success: true })
  const env = {
    DB: db,
    APP: base,
    SERVICE: base,
    MODE: 'sandbox',
    LOGIN: { limit },
    INGRESS: { limit },
    NETWORK: { limit },
    READ_LIMIT: { limit },
  }
  const local = database()
  const state = {
    waitUntil() {},
    getWebSockets() {
      return []
    },
    storage: {
      sql: {
        exec: (sql, ...values) =>
          local.raw
            .prepare(sql)
            .all(...values.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v))),
      },
    },
  }
  const service = new StudySpace(state, env)
  env.SPACE = { idFromName: (s) => s, get: () => service }
  const api = async (path, token, body = {}, origin = env.APP) => {
    const req = new Request(env.SERVICE + '/api/' + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify(path.startsWith('messages/') ? body : { version: 1, ...body }),
    })
    const response = await worker.fetch(req, env, state)
    const result = response.body ? await response.json() : {}
    return { status: response.status, ...result }
  }
  async function client(login) {
    const auth = await api('session', 'fixture-' + login)
    assert.equal(auth.status, 200)
    const invoke = (path, body) => api(path, auth.lease, body)
    return {
      invoke,
      sync: (since = 0) => invoke('sync', { since }),
      cmd: (cmd, operation = randomUUID()) => invoke('command', { cmd, operation }),
    }
  }
  return { db, client, api, env, local }
}

test('migration round trip is exact and repeatable, cannot overwrite a live target', async () => {
  const db = database()
  db.raw.exec(sql)
  db.raw.exec(sql)
  const info = await verify(db, snapshot)
  assert.ok(info.sessions > 4000)
  db.raw.exec("UPDATE weekly SET login='sam' WHERE login='you'")
  await assert.rejects(verify(db, snapshot), /owner mismatch/)
  db.raw.exec("UPDATE weekly SET login='you' WHERE path LIKE 'entries/you/%'")
  db.raw.exec("UPDATE control SET phase='live'")
  assert.throws(() => db.raw.exec(sql))
  const damaged = structuredClone(snapshot)
  damaged.files['wrapped/awards.json'].weeks = {}
  await assert.rejects(verify(db, damaged))
  const dirty = structuredClone(snapshot)
  dirty.files['preferences/you.json'].favoriteProjectIds = ['']
  assert.throws(() => importSql(dirty))
  assert.throws(() => importSql({ ...snapshot, binding: { ...snapshot.binding, extra: 'bad' } }))
  const attack = structuredClone(snapshot)
  attack.files['timers/sam.json'].id = Object.entries(attack.files).find(([p]) =>
    p.startsWith('entries/'),
  )[1][0].id
  assert.throws(() => database().raw.exec(importSql(attack)))
})

test('verified encrypted full Git history, frozen snapshot and independent rollback tree', async () => {
  assert.throws(() => parseRecord('{"future":1,"future":2}'))
  assert.throws(() => parseRecord('{"id":9007199254740993}'))
  const temp = mkdtempSync(join(tmpdir(), 'study-synthetic-'))
  const repo = join(temp, 'mirror')
  mkdirSync(repo)
  const git = (...args) =>
    execFileSync('git', args, { cwd: repo, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      .toString()
      .trim()
  git('init', '-b', 'main')
  git('config', 'user.name', 'Synthetic')
  git('config', 'user.email', 'fixture@example.invalid')
  const fixture = synthetic(10, 45)
  for (const [path, value] of Object.entries(fixture.files)) {
    mkdirSync(join(repo, path, '..'), { recursive: true })
    writeFileSync(join(repo, path), JSON.stringify(value))
  }
  mkdirSync(join(repo, 'legacy'))
  writeFileSync(join(repo, 'legacy/archive.bin'), Buffer.from([1, 2, 3]))
  git('add', '.')
  git('commit', '-qm', 'seed')
  git('commit', '--allow-empty', '-qm', 'second')
  const key = randomBytes(32)
  const restored = protectMirror(repo, join(temp, 'backup'), key, join(temp, 'scratch'))
  const messages = importSql(fixture)
    .split('\n')
    .filter((l) => l.startsWith('INSERT OR IGNORE INTO messages'))
    .join('\n')
  const dump = [
    readFileSync('messaging/migrations/0001_messages.sql', 'utf8'),
    readFileSync('messaging/migrations/0002_binding.sql', 'utf8'),
    "INSERT INTO messaging_binding VALUES(1,'https://workaddict-study-messaging-sandbox.arne753.workers.dev');",
    messages,
  ].join('\n')
  const cipher = seal(Buffer.from(dump), key)
  assert.throws(() => open(cipher, randomBytes(32)))
  const frozen = capture(
    restored,
    { ...fixture, head: git('rev-parse', 'HEAD') },
    open(cipher, key).toString(),
  )
  const db = database()
  db.raw.exec(importSql(frozen))
  await verify(db, frozen, true)
  await verify(db, fixture)
  const snapshotFile = join(temp, 'snapshot.json')
  const sqlFile = join(temp, 'restored.sql')
  const prefix = join(temp, 'verified')
  writeFileSync(snapshotFile, JSON.stringify(frozen))
  writeFileSync(sqlFile, importSql(frozen))
  execFileSync(process.execPath, ['cloud/migrate.mjs', 'verify', snapshotFile, sqlFile, prefix], {
    windowsHide: true,
  })
  const activate = readFileSync(prefix + '.activate.sql', 'utf8')
  db.raw.exec(activate)
  assert.equal(db.prepare("SELECT revision FROM control WHERE phase='live'").first().revision, 2)
  db.raw.exec("UPDATE control SET phase='locked'")
  db.raw.exec(activate)
  assert.equal(db.prepare('SELECT phase FROM control').first().phase, 'locked')
  assert.throws(() => db.raw.exec(importSql(frozen)))
  const trial = create()
  const actor = await trial.client('you')
  assert.equal((await actor.cmd(['addFeatureSuggestion', 'Keep new work', 'Recovery'])).status, 200)
  const fresh = await extract(trial.db)
  rollbackTree(fresh, join(temp, 'reverse'))
  const board = JSON.parse(readFileSync(join(temp, 'reverse/tree/suggestions.json')))
  assert.ok(board.active.some((item) => item.name === 'Keep new work'))
  const restoredInbox = database()
  restoredInbox.raw.exec(readFileSync(join(temp, 'reverse/messages.sql'), 'utf8'))
  checkMessageBinding(restoredInbox, fresh.binding)
  assert.throws(() => checkMessageBinding(restoredInbox, { ...fresh.binding, synthetic: 0 }))
  assert.deepEqual(
    restoredInbox
      .prepare('SELECT * FROM messages ORDER BY id')
      .all()
      .results.map((row) => ({ ...row })),
    fresh.messages,
  )
  const replay = database()
  replay.raw.exec(importSql(fresh))
  await verify(replay, fresh)
})

test('isolated origin, immutable identity, membership, roles and command allowlist', async () => {
  const { db, client, env, api } = create()
  assert.equal((await api('session', 'fixture-you', {}, 'https://example.org')).status, 403)
  assert.equal((await api('session', 'ghu_invalid')).status, 401)
  const me = await client('sam')
  const owner = await client('you')
  const current = await me.sync()
  assert.deepEqual(current.files.find((f) => f[0] === 'preferences/you.json')[2], {})
  assert.equal((await me.invoke('sync', { version: 0 })).status, 400)
  for (const cmd of [
    ['setRole', 'sam', 'leader'],
    ['getWrappedAnalytics'],
    ['constructor'],
    ['__proto__'],
    ['writeMany'],
    ['setDisplayName', 'Forged', 'kim'],
    ['shiftEntries', 'you', {}, 100],
    ['closeFeatureSuggestion', 'study-target', 'delete'],
  ]) {
    assert.notEqual((await me.cmd(cmd)).status, 200, cmd[0])
  }
  assert.equal((await me.cmd(['updateTimer', { login: 'kim' }, 'running-1'])).status, 400)
  assert.equal(
    (await me.cmd(['setProjectFavorite', 'subject-1', true])).error,
    'projectNotAssigned',
  )
  assert.equal((await owner.cmd(['setRole', 'sam', 'leader'])).status, 200)
  assert.equal((await me.cmd(['setRole', 'kim', 'leader'])).status, 403)
  assert.equal((await me.cmd(['setTeamTimeZone', 'Europe/Brussels'])).status, 200)
  const w = (await owner.sync()).files.find((f) => f[0] === 'workspace.json')
  const changed = structuredClone(w[2])
  delete changed.study
  assert.equal((await owner.cmd(['updateWorkspace', changed, w[1]])).status, 400)
  changed.study = w[2].study
  changed.projects.push({ ...changed.projects[0], id: 'unassigned' })
  assert.equal((await owner.cmd(['updateWorkspace', changed, w[1]])).status, 400)
  changed.study.sharedProjectIds.push('unassigned')
  assert.equal((await owner.cmd(['updateWorkspace', changed, w[1]])).status, 200)
  assert.equal((await owner.cmd(['updateWorkspace', changed, w[1]])).status, 409)
  db.raw.exec("UPDATE people SET enabled=0 WHERE login='sam'")
  assert.equal((await me.sync()).status, 401)
  assert.equal((await api('session', 'fixture-sam')).status, 403)
  env.MODE = 'production'
  assert.equal((await owner.sync()).status, 503)
})

test('Pages exchange shares one lease, respects workspace and revocation without GitHub data access', async (t) => {
  const { env, db, api } = create()
  env.MODE = 'production'
  env.SERVICE = 'https://workaddict-study-data.arne753.workers.dev'
  env.APP = 'https://arne753.github.io'
  env.EXPECTED_WORKSPACE = '10001:main'
  db.prepare('UPDATE control SET service=?,app=?,synthetic=0').bind(env.SERVICE, env.APP).run()
  db.raw.exec("UPDATE people SET account='123' WHERE login='you'")
  const token = 'ghu_' + 't'.repeat(30)
  let calls = 0
  env.IDENTITY = {
    verify: async (value) => {
      calls++
      return value === token ? 123 : 777
    },
  }
  assert.equal((await api('session', 'fixture-you')).status, 401)
  assert.equal((await api('session', token, {}, base)).status, 403)
  assert.equal((await api('session', token + 'x')).status, 403)
  env.EXPECTED_WORKSPACE = '10001:other'
  assert.equal((await api('session', token)).status, 503)
  env.EXPECTED_WORKSPACE = '10001:main'
  const { hash } = await import('./tools.mjs')
  const { cloudAdapter, cloudLogin } = await bundle('src/features/data/cloud.ts', {
    MODE: 'production',
    VITE_STUDY_D1: hash(JSON.stringify(['synthetic/study', 'main'])),
  })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.ok(url.startsWith(env.SERVICE + '/api/'))
    const result = await api(
      url.split('/api/')[1],
      init.headers.Authorization.slice(7),
      JSON.parse(init.body),
    )
    return Response.json(result, { status: result.status })
  })
  const session = { token, mode: 'github', repo: 'synthetic/study', branch: 'main' }
  await assert.rejects(cloudAdapter({ ...session, branch: 'elsewhere' }).init())
  assert.equal((await cloudLogin(token)).user.login, 'you')
  await cloudLogin(token)
  const adapter = cloudAdapter(session)
  await Promise.all([adapter.init(), adapter.getCurrentUser()])
  assert.equal(calls, 2)
  assert.equal(db.prepare('SELECT count(*) n FROM leases').first().n, 1)
  db.raw.exec("UPDATE people SET enabled=0 WHERE account='123'")
  await assert.rejects(adapter.setProjectFavorite('subject-0', true))
  env.NETWORK.limit = async () => ({ success: false })
  assert.equal((await api('session', token)).status, 429)
})

test('messages are private, idempotent and fenced at the final write', async () => {
  const { client, db } = create()
  const actor = await client('you')
  const body = {
    id: randomUUID(),
    attemptedAt: Date.now(),
    text: 'Study together?',
    peer: 'kim',
    replyTo: null,
  }
  const send = () => actor.invoke('messages/thread', body)
  assert.equal((await send()).status, 200)
  assert.equal((await send()).status, 200)
  assert.equal(db.prepare("SELECT count(*) n FROM messages WHERE sender='you'").first().n, 1)
  const { handleMessages } = await bundle('messaging-core/index.ts')
  const write = new Request(base + '/api/messages/thread', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, id: randomUUID() }),
  })
  const response = await handleMessages(write, { DB: db }, async () => {
    db.raw.exec("UPDATE control SET phase='locked'")
    return {
      workspace: '10001:main',
      login: 'you',
      accounts: snapshot.people.map((p) => ({ login: p.login, id: p.account })),
      expiresAt: Date.now() + 10000,
      studyFence: true,
    }
  })
  assert.equal(response.status, 409)
  assert.equal(db.prepare("SELECT count(*) n FROM messages WHERE sender='you'").first().n, 1)
})

test('one atomic stop, dropped reply, race, stale click, interrupted SQL and retry', async () => {
  const { db, client } = create()
  const [a, b] = await Promise.all([client('you'), client('you')])
  const since = (await a.sync()).revision
  const fields = { projectId: 'subject-6', tagIds: [], description: 'Close the tab' }
  const start = new Date(Date.now() - 120000).toISOString()
  const first = await a.cmd(['startTimer', fields, start])
  assert.equal(first.status, 200)
  const id = first.result.timer.id
  assert.equal((await b.cmd(['startTimer', fields, start])).status, 409)
  const delta = await b.sync(since)
  assert.deepEqual(
    delta.files.map((row) => row[0]),
    ['timers/you.json'],
  )
  const end = new Date(Date.now() - 1500).toISOString()
  const stop = ['stopTimer', end, { timerId: id, login: 'you' }, null, { originalStart: start }]
  const key = randomUUID()
  db.raw.exec(
    "CREATE TRIGGER broken BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT,'interrupt'); END",
  )
  assert.equal((await a.cmd(stop, key)).status, 503)
  assert.equal(db.prepare('SELECT count(*) n FROM timers WHERE id=?').bind(id).first().n, 1)
  db.raw.exec('DROP TRIGGER broken')
  const saved = await Promise.all([a.cmd(stop, key), b.cmd(stop, key), b.cmd(stop)])
  assert.ok(
    saved.every((s) => s.status === 200 && s.result?.end === end),
    JSON.stringify(saved),
  )
  assert.equal(db.prepare('SELECT count(*) n FROM sessions WHERE id=?').bind(id).first().n, 1)
  assert.equal((await a.cmd(['discardTimer', stop[2]], key)).status, 409)
  const next = await a.cmd(['startTimer', fields, new Date().toISOString()])
  assert.equal((await b.cmd(stop, key)).result.id, id)
  assert.equal(
    (await b.sync()).files.find((r) => r[0] === 'timers/you.json')[2].id,
    next.result.timer.id,
  )
  assert.equal((await b.cmd(['discardTimer', stop[2]])).result, false)
  const old = Object.entries(snapshot.files).find(([path]) => path.startsWith('entries/sam/'))[1][0]
  assert.notEqual(
    (await a.cmd(['saveEntry', { ...old, login: 'you', projectId: 'subject-6' }])).status,
    200,
  )
  db.raw.exec("UPDATE control SET phase='locked'")
  assert.equal(
    (await b.cmd(['discardTimer', { login: 'you', timerId: next.result.timer.id }])).status,
    503,
  )
})

test('bounded history pages and feature workflows, unchanged poll and privacy', async () => {
  const { client, db, local } = create()
  const owner = await client('you'),
    kim = await client('kim')
  const { revision, files } = await owner.sync()
  assert.deepEqual((await owner.sync(revision)).files, [])
  const keys = files.filter((f) => f[0].startsWith('entries/')).map((f) => f.slice(0, 2))
  const entries = []
  let cursor
  do {
    const page = await owner.invoke('history', { keys, cursor })
    assert.equal(page.status, 200)
    entries.push(...page.entries)
    cursor = page.next
  } while (cursor)
  const hits = local.raw.prepare('SELECT count(*) n FROM cold').get().n
  if (Date.now() > Date.UTC(2026, 6, 1)) assert.ok(hits > 0)
  cursor = undefined
  const repeat = []
  do {
    const page = await owner.invoke('history', { keys, cursor })
    repeat.push(...page.entries)
    cursor = page.next
  } while (cursor)
  assert.deepEqual(repeat, entries)
  assert.equal(entries.length, db.prepare('SELECT count(*) n FROM sessions').first().n)
  assert.equal(
    (await owner.invoke('history', { keys: [['preferences/sam.json', '1']] })).status,
    409,
  )
  assert.equal((await owner.cmd(['setDisplayName', 'A Student'])).status, 200)
  assert.equal((await owner.cmd(['setProjectFavorite', 'subject-0', true])).status, 200)
  assert.equal(
    (await owner.cmd(['setFeatureSuggestionVote', 'study-target', 'support'])).status,
    200,
  )
  assert.equal((await owner.cmd(['getWrappedAnalytics'])).status, 200)
  const e = entries.find((x) => x.login === 'you')
  const updated = await owner.cmd(['saveEntry', { ...e, description: 'edited' }, e.start])
  assert.equal(updated.status, 200)
  assert.equal((await owner.cmd(['saveEntry', e, e.start])).status, 409)
  assert.notEqual((await kim.cmd(['deleteEntry', updated.result])).status, 200)
  assert.equal((await owner.cmd(['deleteEntry', updated.result])).status, 200)
  const latest = await extract(db)
  assert.equal(latest.files['preferences/you.json'].future, 'retained')
  const replay = database()
  replay.raw.exec(importSql(latest))
  await verify(replay, latest)
  assert.deepEqual(
    db.prepare('SELECT * FROM weekly ORDER BY path,week').all(),
    replay.prepare('SELECT * FROM weekly ORDER BY path,week').all(),
  )
})

test('completed-week server proof agrees with full history across DST and pool versions', async (t) => {
  t.mock.method(Date, 'now', () => Date.UTC(2027, 0, 12))
  const { client, db } = create()
  const actor = await client('you')
  const { weeklyWrappedAwards } = await bundle('src/domain/weeklyWrapped.ts')
  const { wrappedWeekFromId, wrappedOpeningProof } = await bundle('src/domain/wrappedWeek.ts')
  const { decodeWrappedAwardFile } = await bundle('src/storage/validate.ts')
  const zone = 'Europe/Brussels',
    workspaceId = JSON.stringify([10001, 'main'])
  const entries = Object.entries(snapshot.files)
    .filter(([p]) => p.startsWith('entries/'))
    .flatMap(([, v]) => v)
  const eligibleMembers = new Set(snapshot.people.map((p) => p.login))
  const memberships = decodeWrappedAwardFile(
    snapshot.files['wrapped/awards.json'],
    workspaceId,
  ).memberships
  for (const id of ['2026-W52', '2026-W53', '2027-W01']) {
    const week = wrappedWeekFromId(id, zone)
    const awards = weeklyWrappedAwards({
      workspaceId,
      entries,
      timers: [],
      zone,
      week,
      now: Date.now(),
      verified: true,
      eligibleMembers,
      memberships,
    })
    const proof = wrappedOpeningProof(
      week,
      awards.filter((a) => a.winner.login === 'you').map((a) => a.id),
    )
    const views = { [id]: new Date(Date.now()).toISOString() }
    const bad = await actor.cmd(['recordWrappedViews', views, { ...proof, awardIds: ['bogus'] }])
    assert.equal(bad.status, 409, JSON.stringify(bad))
    const result = await actor.cmd(['recordWrappedViews', views, proof])
    assert.equal(result.status, 200)
    assert.equal((await actor.cmd(['recordWrappedViews', views, proof])).revision, result.revision)
    assert.equal(
      db
        .prepare(
          "SELECT count(*) n FROM openings WHERE path='preferences/you.json' AND rule='completedWeekViews' AND week=?",
        )
        .bind(id)
        .first().n,
      1,
    )
  }
})

test('a partial first week cannot set a prior record', async (t) => {
  t.mock.method(Date, 'now', () => Date.UTC(2027, 0, 12))
  const { weeklyWrappedAwards } = await bundle('src/domain/weeklyWrapped.ts')
  const { wrappedWeekFromId, wrappedOpeningProof } = await bundle('src/domain/wrappedWeek.ts')
  const zone = 'Europe/Brussels',
    week = wrappedWeekFromId('2026-W52', zone)
  const data = synthetic(10, 0)
  const entries = ['2026-03-26T14:00:00.000Z', '2026-12-22T14:00:00.000Z'].map((start, i) => ({
    start,
    end: new Date(Date.parse(start) + (i + 1) * 3600000).toISOString(),
    login: 'you',
    id: 'partial-' + i,
    projectId: null,
    tagIds: [],
    description: '',
    createdAt: start,
    updatedAt: start,
  }))
  for (const entry of entries)
    data.files['entries/you/' + entry.start.slice(0, 7) + '.json'] = [entry]
  const awards = weeklyWrappedAwards({
    workspaceId: JSON.stringify([10001, 'main']),
    entries,
    timers: [],
    zone,
    week,
    now: Date.now(),
    verified: true,
    eligibleMembers: new Set(data.people.map((p) => p.login)),
    memberships: new Map(),
  })
  assert.ok(!awards.some((a) => a.id === 'recordBreaker'))
  const proof = wrappedOpeningProof(
    week,
    awards.map((a) => a.id),
  )
  const actor = await create(importSql(data)).client('you')
  assert.equal(
    (
      await actor.cmd([
        'recordWrappedViews',
        { '2026-W52': new Date(Date.now()).toISOString() },
        proof,
      ])
    ).status,
    200,
  )
})

test('Study App token verified only by helper, no repository check', async () => {
  const env = { CLIENT_ID: 'synthetic', CLIENT_SECRET: 'synthetic-secret' }
  const token = 'ghu_' + 'a'.repeat(30)
  const verify = async (url, init) => {
    assert.equal(url, 'https://api.github.com/applications/synthetic/token')
    assert.equal(JSON.parse(init.body).access_token, token)
    return Response.json({ app: { client_id: 'synthetic' }, user: { id: 123 } })
  }
  assert.equal(await identity(token, env, verify), 123)
  assert.equal(await identity('other', env, verify), null)
  assert.equal(await identity(token, env, async () => new Response(null, { status: 404 })), null)
  await assert.rejects(identity(token, env, async () => new Response(null, { status: 503 })))
  await assert.rejects(
    identity(token, env, async () =>
      Response.json({ app: { client_id: 'untrusted' }, user: { id: 123 } }),
    ),
  )
})
