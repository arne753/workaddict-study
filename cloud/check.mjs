import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import {
  database,
  bundle,
  synthetic,
  importSql,
  importBudget,
  fitsBudget,
  verify,
  extract,
} from './tools.mjs'
import {
  checkMessageBinding,
  gateSql,
  admissionCheck,
  reconcileStops,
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
  return { db, client, api, env, local, state }
}

test('import allowance includes indexes, rejects incomplete, stale and oversubscribed account readings', () => {
  const db = database()
  db.raw.exec(importSql(synthetic(10, 180, 1)))
  const need = importBudget(db)
  assert.ok(need.writes > 10430 && need.bytes > 1060864)
  const reserve = {
    workers: 30000,
    reads: 750000,
    writes: 30000,
    objects: 15000,
    seconds: 6000,
    objectReads: 30000,
    objectWrites: 2000,
    bytes: 5000000,
  }
  const now = Date.UTC(2026, 11, 29, 12)
  const usage = { observedAt: new Date(now).toISOString(), used: { ...reserve }, reserve }
  fitsBudget(need, usage, now)
  assert.throws(() => fitsBudget(need, usage, now + 900001))
  assert.throws(() => fitsBudget(need, { ...usage, reserve: {} }, now))
  for (const key of Object.keys(reserve))
    assert.throws(() => fitsBudget(need, { ...usage, used: { ...reserve, [key]: 1e10 } }, now))
  db.raw.close()
})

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
  const stopped = Object.entries(fixture.files).find(([key]) =>
    key.startsWith('entries/you/'),
  )[1][0]
  const drain = {
    gitReadOnly: true,
    legacyIngressClosed: true,
    messagesFrozen: true,
    unresolvedDevices: 0,
    pendingWrites: 0,
    pendingAlarms: 0,
    running: Object.entries(fixture.files)
      .filter(([key]) => key.startsWith('timers/'))
      .map(([, row]) => row),
    completed: [{ ...stopped, timerId: stopped.id, operation: randomUUID() }],
  }
  for (const failure of [
    { pendingWrites: 1 },
    { pendingAlarms: 1 },
    { unresolvedDevices: 1 },
    { gitReadOnly: false },
    { legacyIngressClosed: false },
    { messagesFrozen: false },
    { running: drain.running.slice(1) },
    { completed: [{ ...drain.completed[0], end: 'wrong' }] },
  ]) {
    assert.throws(() => reconcileStops(fixture.files, { ...drain, ...failure }))
  }
  const frozen = capture(
    restored,
    { ...fixture, drain, head: git('rev-parse', 'HEAD') },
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
  // A renewed App exchange must never substitute another enabled account
  // into an existing browser session, even on a failed lease retry.
  db.raw.exec("UPDATE people SET account='777' WHERE login='sam'; UPDATE leases SET expires=0")
  const original = env.IDENTITY
  env.IDENTITY = { verify: async () => 777 }
  await assert.rejects(adapter.setProjectFavorite('subject-0', true), { kind: 'forbidden' })
  assert.equal(db.prepare('SELECT count(*) n FROM receipts').first().n, 0)
  env.IDENTITY = original
  db.raw.exec("UPDATE people SET enabled=0 WHERE account='123'")
  await assert.rejects(adapter.setProjectFavorite('subject-0', true))
  env.NETWORK.limit = async () => ({ success: false })
  assert.equal((await api('session', token)).status, 429)
})

test('owner-first acceptance requires distinct confirmed enabled accounts and never grants data access', async () => {
  const { db, env, api } = create()
  const origin = 'https://arne753.github.io'
  const service = 'https://workaddict-study-data.arne753.workers.dev'
  const binding = { ...snapshot.binding, synthetic: 0, app: origin, service }
  const ownerId = '234',
    memberId = '345'
  const people = [
    { account: ownerId, enabled: true, admin: true },
    { account: memberId, enabled: true, admin: false },
  ]
  const config = { binding, people, ownerId, memberId }
  assert.throws(() => gateSql({ ...config, memberId: ownerId }))
  assert.throws(() => gateSql({ ...config, ownerId: memberId, memberId: ownerId }))
  assert.throws(() => gateSql({ ...config, binding: snapshot.binding }))
  const owner = 'ghu_' + 'a'.repeat(30),
    member = 'ghu_' + 'b'.repeat(30),
    stranger = 'ghu_' + 'c'.repeat(30)
  const ids = new Map([
    [owner, 234],
    [member, 345],
    [stranger, 456],
  ])
  env.IDENTITY = {
    verify: (token) =>
      identity(token, { CLIENT_ID: 'app', CLIENT_SECRET: 'synthetic' }, async (url, init) => {
        assert.equal(url, 'https://api.github.com/applications/app/token')
        const id = ids.get(JSON.parse(init.body).access_token)
        return id
          ? Response.json({ app: { client_id: 'app' }, user: { id } })
          : new Response(null, { status: 404 })
      }),
  }
  env.MODE = 'production'
  env.APP = origin
  env.SERVICE = service
  env.EXPECTED_WORKSPACE = '10001:main'
  db.raw.exec('DELETE FROM control')
  db.raw.exec(gateSql(config))
  const probe = (token, slot) => api('acceptance', token, { slot })
  assert.equal((await api('session', owner)).status, 503)
  assert.equal((await api('acceptance', owner, { slot: 'owner' }, base)).status, 403)
  assert.equal((await probe('fixture-you', 'owner')).status, 401)
  assert.equal((await probe(member, 'member')).status, 403)
  assert.equal((await probe(stranger, 'owner')).status, 403)
  assert.equal((await probe(owner, 'member')).status, 403)
  env.EXPECTED_WORKSPACE = '10001:else'
  assert.equal((await probe(owner, 'owner')).status, 403)
  env.EXPECTED_WORKSPACE = '10001:main'
  assert.deepEqual(await probe(owner, 'owner'), { status: 200, slot: 'owner' })
  assert.equal((await probe(owner, 'member')).status, 403)
  assert.equal((await api('session', member)).status, 503)
  db.raw.exec('UPDATE admission SET checked=1')
  assert.equal((await probe(member, 'member')).status, 403)
  await probe(owner, 'owner')
  assert.deepEqual(await probe(member, 'member'), { status: 200, slot: 'member' })
  assert.equal(db.prepare('SELECT count(*) n FROM leases').first().n, 0)
  db.prepare("INSERT INTO control VALUES(1,?,?,0,10001,'main',0,1,'locked','test')")
    .bind(service, origin)
    .run()
  db.raw.exec(
    "UPDATE people SET account='234' WHERE login='you';UPDATE people SET account='345' WHERE login='sam'",
  )
  const ready = () => !!db.prepare('SELECT 1 FROM control WHERE ' + admissionCheck).first()
  assert.ok(ready())
  db.raw.exec("UPDATE people SET enabled=0 WHERE account='345'")
  assert.ok(!ready())
  db.raw.exec(
    "UPDATE people SET enabled=1 WHERE account='345'; UPDATE control SET phase='trial',revision=2; UPDATE people SET account='456' WHERE login='kim'",
  )
  assert.equal((await api('session', member)).status, 503)
  assert.equal((await api('session', stranger)).status, 503)
  const ownerRead = await api('session', owner)
  assert.equal(ownerRead.login, 'you')
  assert.equal((await api('session', member)).status, 503)
  assert.equal((await api('sync', ownerRead.lease, { since: 0 })).status, 200)
  const memberRead = await api('session', member)
  assert.equal(memberRead.login, 'sam')
  assert.equal((await api('sync', memberRead.lease, { since: 0 })).status, 200)
  for (const key of [ownerRead.lease, memberRead.lease]) {
    assert.equal(
      (await api('command', key, { cmd: ['setRole', 'kim', 'worker'], operation: randomUUID() }))
        .status,
      503,
    )
    assert.equal((await api('messages/thread', key)).status, 503)
    assert.equal((await api('events', key)).status, 503)
  }
  assert.equal(db.prepare('SELECT count(*) n FROM admission WHERE tested IS NOT NULL').first().n, 2)
  assert.equal(db.prepare('SELECT count(*) n FROM receipts').first().n, 0)
  db.raw.exec("UPDATE control SET phase='locked'")
  assert.equal((await api('sync', memberRead.lease, { since: 0 })).status, 503)
  db.raw.exec(
    "UPDATE people SET account='999' WHERE account='456'; UPDATE control SET phase='live',revision=3",
  )
  for (const key of [ownerRead.lease, memberRead.lease]) {
    assert.equal(
      (await api('command', key, { cmd: ['setRole', 'kim', 'worker'], operation: randomUUID() }))
        .status,
      401,
    )
    assert.equal((await api('messages/thread', key)).status, 401)
    assert.equal((await api('sync', key, { since: 0 })).status, 401)
  }
  assert.equal((await api('acceptance', owner, { slot: 'owner' })).status, 401)
  const a = await api('session', owner),
    b = await api('session', member)
  assert.equal(a.login, 'you')
  assert.equal(b.login, 'sam')
  assert.notEqual(a.lease, b.lease)
  assert.equal((await api('session', stranger)).status, 403)
  const cmd = (key, action, operation = randomUUID()) =>
    api('command', key, { cmd: action, operation })
  const op = randomUUID(),
    action = ['setRole', 'kim', 'worker']
  assert.equal((await cmd(a.lease, action, op)).status, 200)
  assert.equal((await cmd(b.lease, action, op)).status, 409)
  assert.equal((await cmd(b.lease, ['setRole', 'kim', 'leader'])).status, 403)
  assert.equal((await cmd(b.lease, ['getWrappedAnalytics'])).status, 403)
  assert.equal((await cmd(b.lease, ['writeMany'])).status, 403)
  await api('logout', a.lease)
  assert.equal((await api('sync', a.lease, { since: 0 })).status, 401)
  assert.equal((await api('sync', b.lease, { since: 0 })).status, 200)
  ids.delete(member)
  assert.equal((await api('session', member)).status, 401)
  db.raw.exec('UPDATE leases SET expires=0')
  assert.equal((await api('sync', b.lease, { since: 0 })).status, 401)
  ids.set(member, 345)
  const renewed = await api('session', member)
  db.raw.exec("UPDATE people SET enabled=0 WHERE account='345'")
  assert.equal((await api('sync', renewed.lease, { since: 0 })).status, 401)
  assert.equal((await api('session', member)).status, 403)
})

test('production-shaped CLI activation requires two fresh proofs at verification and execution', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'study-activation-'))
  const sample = synthetic(10, 45)
  const binding = {
    ...sample.binding,
    synthetic: 0,
    service: 'https://workaddict-study-data.arne753.workers.dev',
    app: 'https://arne753.github.io',
  }
  const people = sample.people.map((person, i) => ({ ...person, account: String(i + 100) }))
  const manifest = { binding, people, ownerId: '100', memberId: '101' }
  const expected = { ...sample, binding, people }
  const prefix = join(temp, 'safe')
  const json = prefix + '.json',
    sql = prefix + '.sql'
  const cli = (...args) =>
    execFileSync(process.execPath, ['cloud/migrate.mjs', ...args], {
      windowsHide: true,
      stdio: 'pipe',
    })
  writeFileSync(json, JSON.stringify(manifest))
  cli('gate', json, prefix + '.gate.sql')
  const seed = readFileSync(prefix + '.gate.sql', 'utf8') + importSql(expected)
  writeFileSync(json, JSON.stringify(expected))
  writeFileSync(sql, seed)
  assert.throws(() => cli('verify', json, sql, prefix))
  const preflight = 'UPDATE admission SET checked=unixepoch()*1000;'
  writeFileSync(sql, seed + '\n' + preflight)
  cli('verify', json, sql, prefix)
  const activate = readFileSync(prefix + '.activate.sql', 'utf8')
  const trial = readFileSync(prefix + '.trial.sql', 'utf8')
  const db = database()
  db.raw.exec(seed)
  for (const denial of [
    'UPDATE admission SET checked=1',
    "UPDATE admission SET workspace='10001:wrong'",
    "UPDATE people SET enabled=0 WHERE account='101'",
    "UPDATE admission SET checked=checked-1000 WHERE slot='member'",
    "DELETE FROM admission WHERE slot='owner'",
  ]) {
    db.raw.exec('SAVEPOINT change;' + preflight + denial + ';' + trial + activate)
    assert.equal(db.prepare('SELECT phase FROM control').first().phase, 'locked')
    db.raw.exec('ROLLBACK TO change; RELEASE change;')
  }
  db.raw.exec(preflight + trial + activate)
  const phase = () => db.prepare('SELECT phase FROM control').first().phase
  assert.equal(phase(), 'trial')
  db.raw.exec("UPDATE admission SET tested=unixepoch()*1000 WHERE slot='owner';" + activate)
  assert.equal(phase(), 'trial')
  db.raw.exec("UPDATE admission SET tested=1 WHERE slot='member';" + activate)
  assert.equal(phase(), 'trial')
  db.raw.exec('UPDATE admission SET tested=unixepoch()*1000;' + activate)
  assert.equal(db.prepare("SELECT revision FROM control WHERE phase='live'").first().revision, 3)
  db.raw.exec("UPDATE control SET phase='locked';" + activate)
  assert.equal(db.prepare('SELECT phase FROM control').first().phase, 'locked')
  db.raw.close()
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

test('stale proof is retried from fresh inputs and push reaches only current leases', async () => {
  const { client, api, state, db } = create()
  const actor = await client('you')
  const { lease } = await api('session', 'fixture-kim')
  const { hash } = await import('./tools.mjs')
  const digest = hash(lease)
  const sent = []
  let closed = 0
  state.getWebSockets = () => [
    {
      send: (text) => sent.push(text),
      close: () => closed++,
      deserializeAttachment: () => ({
        account: 'kim',
        digest,
        expires: Date.now() + 10000,
        push: true,
      }),
    },
  ]
  const { revision } = await actor.sync()
  const start = new Date(Date.now() - 120000).toISOString()
  const timer = (
    await actor.cmd([
      'startTimer',
      { description: 'Lecture', projectId: 'subject-6', tagIds: [] },
      start,
    ])
  ).result.timer
  const stale = await actor.cmd(['getWrappedTrophies', '2026-W52', revision])
  assert.equal(stale.status, 200)
  assert.equal(stale.stale, true)
  assert.equal(stale.revision, revision + 1)
  assert.equal(db.prepare('SELECT revision FROM control').first().revision, revision + 1)
  assert.equal(
    (
      await actor.cmd([
        'stopTimer',
        new Date().toISOString(),
        { login: 'you', timerId: timer.id },
        null,
        { originalStart: start },
      ])
    ).status,
    200,
  )
  const [first, second] = sent.map(JSON.parse)
  assert.equal(first.event, 'timers')
  assert.equal(second.event, 'history')
  assert.equal(first.revision + 1, second.revision)
  assert.equal(second.files.find((f) => f[0].startsWith('entries/'))[2].add[0].id, timer.id)
  assert.ok(second.files.every(([key]) => /^(entries|timers)\//.test(key)))
  await actor.cmd(['setProjectFavorite', 'subject-0', true])
  assert.equal(sent.at(-1), 'settings')
  await api('logout', lease)
  await actor.cmd([
    'startTimer',
    { description: 'private', projectId: 'subject-6', tagIds: [] },
    start,
  ])
  assert.equal(closed, 1)
  assert.equal(sent.length, 3)
})

test('a later history group conflicts with a concurrent edit and recovers without refetching completed groups', async (t) => {
  const { client, api } = create()
  const actor = await client('you')
  const { cloudAdapter } = await bundle('src/features/data/cloud.ts', { MODE: 'study-d1' })
  let conflict = 0,
    calls = 0
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.ok(url.startsWith(base + '/api/'))
    const body = JSON.parse(init.body)
    const path = url.split('/api/')[1]
    if (path === 'history' && ++calls === 2) {
      const target = body.keys.find(([key]) => snapshot.files[key]?.length)?.[0]
      const e = snapshot.files[target][0]
      const updated = await actor.cmd([
        'saveEntry',
        { ...e, description: 'Concurrent change' },
        e.start,
      ])
      assert.equal(updated.status, 200)
    }
    const result = await api(path, init.headers.Authorization.slice(7), body)
    if (result.status === 409) conflict++
    return Response.json(result, { status: result.status })
  })
  const adapter = cloudAdapter({
    mode: 'github',
    token: 'fixture-you',
    repo: 'synthetic/study',
    branch: 'main',
  })
  await adapter.init()
  const history = await adapter.listStudyHistory()
  assert.equal(conflict, 1)
  const sourceIds = Object.entries(snapshot.files)
    .filter(([path]) => path.startsWith('entries/'))
    .flatMap(([, rows]) => rows.map((e) => e.id))
    .sort()
  assert.equal(history.entries.length, sourceIds.length)
  assert.ok(
    history.entries
      .map((e) => e.id)
      .sort()
      .every((id, i) => sourceIds[i] === id),
  )
  assert.equal(history.entries.filter((e) => e.description === 'Concurrent change').length, 1)
  assert.ok(calls <= 6)
})

test('frozen active timers keep their IDs through activation, old receipt retry and reverse export', async (t) => {
  const instant = Date.UTC(2026, 11, 30, 0, 20)
  t.mock.method(Date, 'now', () => instant)
  const source = synthetic(10, 45, 1, instant - 3600000)
  const sam = source.files['timers/sam.json']
  const kim = source.files['timers/kim.json']
  const { client, db } = create(importSql(source))
  const actor = await client('sam')
  const end = new Date(instant - 1000).toISOString()
  const operation = randomUUID()
  const stop = [
    'stopTimer',
    end,
    { timerId: sam.id, login: 'sam' },
    null,
    { originalStart: sam.start, observedVersion: 'old-git-version' },
  ]
  const first = await actor.cmd(stop, operation)
  assert.equal(first.status, 200)
  assert.equal(first.result.id, sam.id)
  assert.equal(first.result.start, sam.start)
  assert.equal(first.result.end, end)
  db.raw.exec('DELETE FROM receipts')
  const retry = await actor.cmd(stop, operation)
  assert.deepEqual(retry.result, first.result)
  db.raw.exec("UPDATE control SET phase='locked'")
  const frozen = await extract(db)
  const history = Object.entries(frozen.files)
    .filter(([key]) => key.startsWith('entries/'))
    .flatMap(([, rows]) => rows)
  assert.equal(history.filter((row) => row.id === sam.id).length, 1)
  assert.deepEqual(frozen.files['timers/kim.json'], kim)
  assert.deepEqual(frozen.files['wrapped/awards.json'], source.files['wrapped/awards.json'])
  const rebuilt = database()
  rebuilt.raw.exec(importSql(frozen))
  await verify(rebuilt, frozen, true)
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
    assert.equal(init.redirect, 'manual')
    assert.equal(init.method, 'POST')
    assert.equal(JSON.parse(init.body).access_token, token)
    return Response.json({ app: { client_id: 'synthetic' }, user: { id: 123 } })
  }
  assert.equal(await identity(token, env, verify), 123)
  assert.equal(await identity('other', env, verify), null)
  assert.equal(await identity(token, env, async () => new Response(null, { status: 404 })), null)
  let calls = 0
  await assert.rejects(
    identity(token, env, async (url, init) => {
      calls++
      assert.equal(init.redirect, 'manual')
      return Response.redirect('https://untrusted.invalid/', 307)
    }),
    /Identity check unavailable/,
  )
  assert.equal(calls, 1)
  await assert.rejects(identity(token, env, async () => new Response(null, { status: 503 })))
  await assert.rejects(
    identity(token, env, async () =>
      Response.json({ app: { client_id: 'untrusted' }, user: { id: 123 } }),
    ),
  )
})

test('exams upgrade an existing synthetic workspace and expose just the local nearest day', async (t) => {
  const migration = readFileSync('cloud/migrations/0001_exams.sql', 'utf8')
  const { db, client, state } = create(sql.replace(migration, ''))
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='exams'").first(), null)
  const before = await extract(db)
  db.raw.exec(migration)
  db.raw.exec(migration)
  assert.deepEqual(await extract(db), before)

  // Brussels jumps forward during this day. Advance across local midnight
  // without changing the browser time zone, selected period or D1 revision.
  let now = Date.parse('2027-03-27T23:10:00Z')
  t.mock.method(Date, 'now', () => now)
  const you = await client('you')
  const sam = await client('sam')
  const sync = (member, since = 0) => member.invoke('sync', { since, exams: true })
  const empty = await sync(sam)
  assert.deepEqual(empty.exams, { today: '2027-03-28', members: {} })
  assert.equal((await you.sync()).exams, undefined)
  const notices = []
  state.getWebSockets = () => [
    {
      deserializeAttachment: () => ({ expires: now + 10000 }),
      send: (event) => notices.push(event),
    },
  ]
  const save = (member, projectId, date, before = null, operation) =>
    member.cmd(['changeExam', { before, after: { projectId, date } }], operation)
  const remove = (member, before) => member.cmd(['changeExam', { before, after: null }])
  const today = '2027-03-28'
  const tomorrow = '2027-03-29'
  const op = randomUUID()
  const first = await save(you, 'subject-1', today, null, op)
  assert.equal(first.status, 200)
  assert.deepEqual((await save(you, 'subject-1', today, null, op)).result, first.result)
  assert.equal((await save(you, 'subject-1', today)).error, 'examDuplicate')
  const second = await save(you, 'subject-0', today)
  const next = await save(you, 'subject-5', tomorrow)
  const past = await save(you, 'subject-6', '2027-03-27')
  const theirs = await save(sam, 'subject-4', tomorrow)
  assert.deepEqual(notices, Array(5).fill('exams'))
  assert.equal((await save(you, 'subject-0', today, next.result)).error, 'examDuplicate')
  for (const bad of [
    '2027-02-29',
    '2027-04-31',
    '0000-01-01',
    '2027-3-7',
    today + 'T00:00:00Z',
    1,
    null,
  ])
    assert.equal((await save(you, 'subject-1', bad)).status, 400)
  for (const invalid of ['subject-3', 'subject-7', 'not-here'])
    assert.equal((await save(you, invalid, today)).error, 'projectNotAssigned')
  assert.equal((await save(sam, 'subject-0', tomorrow)).error, 'projectNotAssigned')
  assert.equal((await save(sam, 'subject-5', tomorrow, first.result)).error, 'conflict')
  assert.equal((await remove(you, theirs.result)).error, 'conflict') // even repository admins
  assert.equal((await sam.invoke('exams', { account: 'you' })).status, 400)
  assert.equal(
    (
      await sam.cmd([
        'changeExam',
        { before: null, after: { projectId: 'subject-5', date: tomorrow }, login: 'you' },
      ])
    ).status,
    400,
  )
  assert.deepEqual(
    Object.values(await sam.invoke('exams')).filter((e) => e?.id),
    [theirs.result],
  )
  assert.deepEqual(
    Object.values(await you.invoke('exams')).filter((e) => e?.id),
    [past.result, second.result, first.result, next.result],
  )
  const shared = await sync(sam, empty.revision)
  assert.deepEqual(shared.files, [])
  assert.deepEqual(shared.exams.members, {
    you: { date: today, subjects: ['Numerical Methods', 'Thermodynamics'] },
    sam: { date: tomorrow, subjects: ['Physiology'] },
  })
  assert.deepEqual((await sync(you)).exams, shared.exams)
  assert.equal(JSON.stringify(shared).includes(next.result.id), false)
  const changed = await save(you, 'subject-2', tomorrow, second.result)
  assert.equal(changed.result.id, second.result.id)
  assert.equal((await remove(you, second.result)).error, 'conflict')
  assert.deepEqual((await sync(sam)).exams.members.you.subjects, ['Thermodynamics'])
  assert.equal((await remove(you, changed.result)).status, 200)
  const frozen = await extract(db)
  assert.equal(frozen.exams.length, 4)
  const restored = database()
  restored.raw.exec(importSql(frozen))
  await verify(restored, frozen, true)
  const dir = join(mkdtempSync(join(tmpdir(), 'exams-')), 'recovery')
  rollbackTree(frozen, dir)
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'exams.json'), 'utf8')).exams, frozen.exams)
  assert.throws(() => readFileSync(join(dir, 'tree', 'exams.json')), { code: 'ENOENT' })
  restored.raw.exec('DELETE FROM exams')
  await assert.rejects(verify(restored, frozen), /differs for exams/)
  const rev = (await sync(you)).revision
  now = Date.parse('2027-03-28T21:59:59.999Z')
  const late = await client('sam')
  assert.equal((await sync(late, rev)).exams.members.you.date, today)
  now++
  const rolled = await sync(late, rev)
  assert.equal(rolled.revision, rev)
  assert.deepEqual(rolled.exams.members.you, { date: tomorrow, subjects: ['Statistics'] })
  const owner = await client('you')
  assert.equal((await remove(owner, next.result)).status, 200)
  assert.equal((await sync(late)).exams.members.you, undefined)
  db.raw.exec("UPDATE people SET enabled=0 WHERE account='sam'")
  assert.equal((await late.invoke('exams')).status, 401)
  assert.equal((await remove(late, theirs.result)).status, 401)
  assert.deepEqual((await sync(owner)).exams.members, {})
})

test('exam summary tolerates a legacy workspace with an invalid time zone', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2027-03-27T23:59:59Z'))
  const { db, client } = create()
  db.raw.exec(
    `UPDATE parts SET extra=json_set(extra,'$.timeZone','Invalid/Zone') WHERE path='workspace.json'`,
  )
  const owner = await client('you')
  const sync = await owner.invoke('sync', { exams: true, since: 0 })
  assert.equal(sync.status, 200)
  assert.equal(sync.exams.today, '2027-03-27')
})

test('archived and missing subjects remain manageable without reviving access', async () => {
  const { db, client } = create()
  db.raw.exec(`INSERT INTO exams VALUES ('you','old','subject-7','2099-01-01'),
    ('you','gone','missing','2099-01-01')`)
  const you = await client('you')
  const peer = await client('sam')
  const { exams } = await peer.invoke('sync', { exams: true, since: 0 })
  assert.deepEqual(exams.members.you.subjects, [null, 'Past exams'])
  const [gone, old] = Object.values(await you.invoke('exams')).filter((e) => e?.id)
  assert.equal(
    (
      await you.cmd([
        'changeExam',
        { before: old, after: { projectId: 'subject-7', date: '2099-01-02' } },
      ])
    ).error,
    'projectNotAssigned',
  )
  assert.equal(
    (
      await you.cmd([
        'changeExam',
        { before: old, after: { projectId: 'subject-6', date: '2099-01-02' } },
      ])
    ).status,
    200,
  )
  assert.equal((await you.cmd(['changeExam', { before: gone, after: null }])).status, 200)
  db.raw.exec("UPDATE control SET phase='locked'")
  assert.equal((await you.invoke('exams')).status, 503)
})
