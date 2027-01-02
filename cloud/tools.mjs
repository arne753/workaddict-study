// Node 22.13+ offline migration utilities. Never contact a data repository.
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { build } from 'esbuild'

export async function bundle(entry, env = {}) {
  const built = await build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
    define: { 'import.meta.env': JSON.stringify(env) },
    logLevel: 'silent',
  })
  return import(
    'data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].contents).toString('base64')
  )
}
export const { weekChanges, totals } = await bundle('cloud/src/weeks.ts')
const { changes, kind, insert, asEntry, expand } = await bundle('cloud/src/records.ts')
export const schema =
  readFileSync('cloud/schema.sql', 'utf8') +
  readFileSync('cloud/migrations/0001_exams.sql', 'utf8') +
  '\n' +
  readFileSync('messaging/migrations/0001_messages.sql', 'utf8').replace(
    /CREATE (TABLE|INDEX|TRIGGER) /g,
    'CREATE $1 IF NOT EXISTS ',
  )
export const hash = (s) => createHash('sha256').update(s).digest('hex')
export function ensure(condition, label) {
  if (!condition) throw Error(label)
}
export function database() {
  const raw = new DatabaseSync(':memory:')
  raw.exec('PRAGMA foreign_keys=ON')
  const prepare = (sql) => {
    const stmt = raw.prepare(sql)
    let args = []
    const all = () => {
      const results = stmt.all(...args)
      return { results }
    }
    return {
      bind(...values) {
        args = values
        return this
      },
      all,
      first() {
        return all().results[0] ?? null
      },
      run() {
        return stmt.run(...args)
      },
    }
  }
  return {
    raw,
    prepare,
    batch(list) {
      raw.exec('BEGIN')
      try {
        const out = list.map((s) => s.all())
        raw.exec('COMMIT')
        return out
      } catch (error) {
        raw.exec('ROLLBACK')
        throw error
      }
    },
  }
}

const stringify = JSON.stringify
function* statements(snapshot) {
  const { binding, files, people, messages, archives } = snapshot
  ensure(
    binding &&
      Number.isSafeInteger(binding.repo_id) &&
      binding.repo_id > 0 &&
      [0, 1].includes(binding.synthetic) &&
      binding.branch &&
      binding.repo &&
      binding.service.startsWith('https://') &&
      binding.app.startsWith('https://'),
    'invalid workspace',
  )
  ensure(
    people.some((p) => p.admin && p.enabled) &&
      files['workspace.json'] &&
      files['tracker.json']?.schemaVersion === 1,
    'missing owner or metadata',
  )
  ensure(
    Object.keys(binding).sort().join() === 'app,branch,repo,repo_id,service,synthetic',
    'unexpected binding fields',
  )
  const stamp = hash(stringify(snapshot))
  const control = insert('control', {
    singleton: 1,
    ...binding,
    revision: 1,
    phase: 'loading',
    source_hash: stamp,
  })
  control.sql += ` ON CONFLICT(singleton) DO UPDATE SET revision=CASE WHEN source_hash=excluded.source_hash AND revision=1 AND phase IN ('loading','locked') THEN 1 ELSE 0 END`
  yield control
  for (const { account, login, admin, enabled, ...extra } of people) {
    ensure(
      typeof account === 'string' &&
        (binding.synthetic === 1 || /^[1-9]\d*$/.test(account)) &&
        /^[a-z0-9][a-z0-9-]{0,38}$/i.test(login) &&
        typeof admin === 'boolean' &&
        typeof enabled === 'boolean',
      'invalid verified member',
    )
    yield insert('people', {
      account,
      login,
      admin: +admin,
      enabled: +enabled,
      extra: stringify(extra),
    })
  }
  for (const { account, id, project, day } of snapshot.exams ?? []) {
    yield insert('exams', { account, id, project, day })
  }
  for (const [path, data] of Object.entries(files)) {
    ensure(kind(path) !== 'archive', 'unexpected application path')
    const rows = changes(path, undefined, data, 1)
    if (kind(path) === 'sessions') {
      const canonical = stringify(
        data.map((e) =>
          Object.fromEntries(Object.entries(e).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
        ),
      )
      rows[0].args[2] = createHash('sha1')
        .update('blob ' + Buffer.byteLength(canonical) + '\0' + canonical)
        .digest('hex')
    }
    yield* rows
    if (kind(path) === 'sessions')
      yield* weekChanges(path, [], data, files['workspace.json'].timeZone ?? 'UTC')
  }
  for (const [path, content] of Object.entries(archives))
    yield insert('archives', { path, content })
  for (const row of messages) {
    ensure(
      Object.keys(row).sort().join() ===
        'body,expires_at,id,read_at,recipient,reply_to,sender,sent_at,workspace',
      'unexpected message fields',
    )
    ensure(row.workspace === binding.repo_id + ':' + binding.branch, 'foreign message')
    yield insert('messages', row)
  }
  yield { sql: "UPDATE control SET phase='locked' WHERE singleton=1", args: [] }
}

function sqlValue(value) {
  if (value === null) return 'NULL'
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value)
  ensure(typeof value === 'string' && !value.includes('\0'), 'unsupported scalar')
  // Quoted SQL can contain physical line breaks and punctuation interpreted
  // as statement separators by importers. Encode those as hex.
  if (/[\r\n;]/.test(value)) return "CAST(X'" + Buffer.from(value).toString('hex') + "' AS TEXT)"
  return "'" + value.replaceAll("'", "''") + "'"
}
const allowed = new Set([
  'control',
  'people',
  'timers',
  'sessions',
  'parts',
  'projects',
  'links',
  'groups_study',
  'roles',
  'weekly',
  'suggestions',
  'votes',
  'openings',
  'awards',
  'messages',
  'exams',
  'archives',
])
// Conservative single-pass allowance. Count each table row and each index
// entry, including implicit indexes. Round up for metadata and control changes.
// Re-check actual account counters before any retry or separate bulk operation.
export function importBudget(db) {
  let records = 0,
    indexed = 0
  for (const name of allowed) {
    const count = db.prepare('SELECT count(*) n FROM ' + name).first().n
    const indexes = db.prepare('PRAGMA index_list(' + name + ')').all().results.length
    records += count
    indexed += count * (1 + indexes)
  }
  const bytes =
    db.prepare('PRAGMA page_count').first().page_count *
    db.prepare('PRAGMA page_size').first().page_size
  return {
    bytes: Math.ceil(bytes * 1.25),
    reads: records * 20 + 1000,
    writes: Math.ceil(indexed * 1.25) + 500,
  }
}
export function fitsBudget(needed, usage, now = Date.now()) {
  const observed = Date.parse(usage?.observedAt)
  ensure(
    Number.isFinite(observed) &&
      observed <= now &&
      now - observed <= 900000 &&
      Math.floor(observed / 86400000) === Math.floor(now / 86400000),
    'stale quota reading',
  )
  for (const [name, limit] of Object.entries({
    workers: 100000,
    reads: 5000000,
    writes: 100000,
    objects: 100000,
    seconds: 13000,
    objectReads: 5000000,
    objectWrites: 100000,
    bytes: 5000000000,
  })) {
    const used = usage.used?.[name],
      reserve = usage.reserve?.[name]
    ensure(
      Number.isFinite(used) && used >= 0 && Number.isFinite(reserve) && reserve > 0,
      'missing quota',
    )
    ensure(used + reserve + (needed[name] ?? 0) <= limit, 'insufficient quota')
  }
  ensure(needed.bytes <= 500000000, 'target exceeds free storage')
}

export function importSql(snapshot) {
  const out = [schema]
  for (const { sql, args } of statements(snapshot)) {
    const table = sql.match(/^INSERT (?:OR REPLACE )?INTO (\w+)/)?.[1]
    if (table) ensure(allowed.has(table), 'unexpected table')
    let index = 0
    const text = sql.replace(/\?/g, () => sqlValue(args[index++]))
    ensure(
      index === args.length && Buffer.byteLength(text) < 99000,
      'oversized row, offline resolution required',
    )
    out.push(
      (table && !['control', 'parts'].includes(table)
        ? text.replace('INSERT INTO', 'INSERT OR IGNORE INTO')
        : text) + ';',
    )
  }
  return out.join('\n')
}

export async function extract(db) {
  const control = db.prepare('SELECT * FROM control').first()
  ensure(control && control.phase !== 'loading', 'incomplete import')
  const { repo, repo_id, branch, service, app, synthetic } = control
  const binding = { repo, repo_id, branch, service, app, synthetic }
  const people = db
    .prepare('SELECT * FROM people ORDER BY account')
    .all()
    .results.map((p) => ({
      account: p.account,
      login: p.login,
      admin: !!p.admin,
      enabled: !!p.enabled,
      ...JSON.parse(p.extra),
    }))
  const parts = db.prepare('SELECT * FROM parts WHERE extra IS NOT NULL').all().results
  const files = Object.fromEntries(
    (
      await expand(
        db,
        parts.filter((p) => p.kind !== 'sessions'),
      )
    ).map(({ part, data }) => [part.path, data]),
  )
  for (const part of parts) if (part.kind === 'sessions') files[part.path] = []
  for (const row of db.prepare('SELECT * FROM sessions ORDER BY path,ordinal').all().results)
    files[row.path].push(asEntry(row))
  const archives = Object.fromEntries(
    db
      .prepare('SELECT * FROM archives')
      .all()
      .results.map((a) => [a.path, a.content]),
  )
  const messages = db
    .prepare('SELECT * FROM messages ORDER BY id')
    .all()
    .results.map((r) => ({ ...r }))
  // Pre-migration SQL backups have no exam table. Keep the legacy snapshot
  // shape (and its source hash) when there are no exams.
  const exams = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='exams'")
    .first()
    ? db
        .prepare('SELECT * FROM exams ORDER BY account,id')
        .all()
        .results.map((row) => ({ ...row }))
    : []
  return { binding, people, files, archives, messages, ...(exams.length ? { exams } : {}) }
}

export async function verify(db, snapshot, initial = false) {
  const state = db.prepare('SELECT * FROM control').first()
  if (initial)
    ensure(
      state?.revision === 1 &&
        state.phase === 'locked' &&
        state.source_hash === hash(stringify(snapshot)),
      'wrong frozen source',
    )
  for (const part of db
    .prepare("SELECT path,extra FROM parts WHERE kind='sessions' AND extra IS NOT NULL")
    .all().results) {
    const data = snapshot.files[part.path]
    const canonical = stringify(
      data.map((e) =>
        Object.fromEntries(Object.entries(e).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
      ),
    )
    const digest = createHash('sha1')
      .update('blob ' + Buffer.byteLength(canonical) + '\0' + canonical)
      .digest('hex')
    ensure(part.extra === digest, 'history digest mismatch')
  }
  const copy = await extract(db)
  ensure(isDeepStrictEqual(copy.exams ?? [], snapshot.exams ?? []), 'round trip differs for exams')
  const weekly = new Map(
    db
      .prepare('SELECT path,login,week,ms FROM weekly')
      .all()
      .results.map((row) => {
        ensure(row.login === row.path.split('/')[1], 'weekly rollup owner mismatch')
        return [row.path + '/' + row.week, row.ms]
      }),
  )
  for (const [path, data] of Object.entries(snapshot.files))
    if (kind(path) === 'sessions') {
      for (const [week, ms] of totals(data, snapshot.files['workspace.json'].timeZone ?? 'UTC')) {
        ensure(weekly.get(path + '/' + week) === ms, 'weekly rollup mismatch')
        weekly.delete(path + '/' + week)
      }
    }
  ensure(!weekly.size, 'orphaned weekly rollup')
  const expected = {
    ...snapshot,
    people: [...snapshot.people].sort(by('account')),
    messages: [...snapshot.messages].sort(by('id')),
  }
  for (const key of ['binding', 'people', 'files', 'archives', 'messages']) {
    if (key === 'files')
      for (const [path, data] of Object.entries(snapshot.files))
        ensure(isDeepStrictEqual(data, copy.files[path]), 'round trip differs for ' + kind(path))
    ensure(isDeepStrictEqual(copy[key], expected[key]), 'round trip differs for ' + key)
  }
  ensure(
    db.prepare('PRAGMA integrity_check').first().integrity_check === 'ok' &&
      !db.prepare('PRAGMA foreign_key_check').first(),
    'SQLite integrity',
  )
  const groupedTotals = (field) =>
    db
      .prepare(
        `SELECT ${field} AS subject, count(*) AS n, sum(unixepoch(finish)-unixepoch(start)) AS seconds FROM sessions GROUP BY ${field}`,
      )
      .all().results
  const entries = Object.entries(snapshot.files)
    .filter(([path]) => kind(path) === 'sessions')
    .flatMap(([, v]) => v)
  for (const field of ['login', 'project']) {
    const groups = new Map()
    for (const entry of entries) {
      const key = field === 'login' ? entry.login : entry.projectId
      const group = groups.get(key) ?? { n: 0, seconds: 0, ms: 0 }
      group.n++
      group.seconds +=
        Math.floor(Date.parse(entry.end) / 1000) - Math.floor(Date.parse(entry.start) / 1000)
      group.ms += Date.parse(entry.end) - Date.parse(entry.start)
      groups.set(key, group)
    }
    const rows = groupedTotals(field)
    ensure(
      rows.length === groups.size &&
        rows.every(
          (r) => groups.get(r.subject)?.n === r.n && groups.get(r.subject)?.seconds === r.seconds,
        ),
      'SQL totals',
    )
    const ms = new Map()
    for (const e of Object.entries(copy.files)
      .filter(([path]) => kind(path) === 'sessions')
      .flatMap(([, v]) => v)) {
      const key = field === 'login' ? e.login : e.projectId
      ms.set(key, (ms.get(key) ?? 0) + Date.parse(e.end) - Date.parse(e.start))
    }
    ensure(
      [...groups].every(([key, v]) => v.ms === ms.get(key)),
      'millisecond totals',
    )
  }
  return {
    sessions: entries.length,
    people: copy.people.length,
    messages: copy.messages.length,
    archives: Object.keys(copy.archives).length,
    bytes:
      db.prepare('PRAGMA page_count').first().page_count *
      db.prepare('PRAGMA page_size').first().page_size,
  }
}
const by = (field) => (a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0)

export function synthetic(count = 12, days = 365, perDay = 1, now = Date.now()) {
  const iso = (n) => new Date(n).toISOString()
  const service = 'https://workaddict-study-d1-lab.arne753.workers.dev'
  const binding = {
    repo: 'synthetic/study',
    repo_id: 10001,
    branch: 'main',
    service,
    app: service,
    synthetic: 1,
  }
  const people = Array.from({ length: count }, (_, i) => {
    const login =
      [
        'you',
        'sam',
        'kim',
        'alex',
        'riley',
        'noor',
        'maya',
        'avery',
        'lina',
        'leo',
        'esther',
        'jules',
      ][i] ?? 'student-' + i
    return { login, account: login, enabled: true, admin: i === 0, avatarUrl: null }
  })
  const createdAt = iso(now - (days + 10) * 86400000)
  const projects = [
    'Numerical Methods',
    'Thermodynamics',
    'Dynamics',
    'Anatomy',
    'Physiology',
    'Statistics',
    'Study Skills',
    'Past exams',
  ].map((name, i) => ({
    name,
    id: 'subject-' + i,
    archived: i === 7,
    color: ['#818cf8', '#2dd4bf', '#60a5fa', '#fb7185', '#c084fc', '#fbbf24', '#34d399', '#94a3b8'][
      i
    ],
  }))
  const files = {
    'workspace.json': {
      projects,
      tags: [],
      timeZone: 'Europe/Brussels',
      extension: { future: true },
      study: {
        groups: [0, 1].map((n) => ({
          id: 'group-' + n,
          name: n ? 'Physiotherapy' : 'Industrial Engineering',
          members: people.filter((_, i) => i % 2 === n).map((p) => p.login),
          projectIds: projects.slice(3 * n, 3 * n + 3).map((p) => p.id),
        })),
        direct: [{ login: 'you', projectIds: ['subject-5'] }],
        sharedProjectIds: ['subject-6', 'subject-7'],
      },
    },
    'tracker.json': { schemaVersion: 1, createdAt },
    'roles.json': { roles: { alex: 'leader', sam: 'editor' }, extension: 1 },
    'wrapped/awards.json': {
      weeks: { '2026-W48': { sam: ['grinder', 'nightOwl'], you: ['focusser'] } },
      completedWeekAwards: { '2026-W52': { kim: ['peakDay'] } },
      memberships: Object.fromEntries(
        people.map(({ login }) => [login, [{ joinedAt: createdAt }]]),
      ),
      future: [],
    },
    'preferences/workspace/display-names.json': {
      names: { kim: 'Kim Park', sam: 'Sam Rivera', alex: 'Alex Morgan' },
    },
    'suggestions.json': {
      active: [
        {
          id: 'study-target',
          name: 'Weekly study targets',
          description: 'Let each person set a weekly goal.',
          author: 'kim',
          createdAt,
          votes: { alex: 'neutral', sam: 'support' },
        },
      ],
    },
  }
  const midnight = Date.parse(iso(now).slice(0, 10) + 'T00:00:00Z')
  for (const [i, { login }] of people.entries()) {
    files['preferences/' + login + '.json'] = {
      favoriteProjectIds: ['subject-6'],
      wrappedViews: { '2026-W48': null },
      future: 'retained',
    }
    for (let d = 0; d < days; d++)
      for (let j = 0; j < perDay; j++) {
        const start = midnight - 86400000 * d + ((8 + (i % 6) + j * 3) % 23) * 3600000 + i * 1234
        const end = start + (35 + ((d + i) % 63)) * 60000
        if (end > now) continue
        const day = iso(start)
        const entry = {
          id: hash(login + day).slice(0, 8) + '-abc1-4abc-8123-' + hash(day + login).slice(0, 12),
          login,
          start: day,
          end: iso(end),
          description: [
            'Practice problems',
            'Lecture notes',
            'Study group review',
            'Exam preparation',
          ][d % 4],
          projectId: 'subject-' + (d % 11 === 5 ? 7 : d % 4 === 0 ? 6 : (i % 2) * 3 + (d % 3)),
          tagIds: [],
          createdAt: iso(end),
          updatedAt: iso(end),
        }
        if (d === 3) entry.future = 'preserved'
        ;(files[`entries/${login}/${day.slice(0, 7)}.json`] ??= []).push(entry)
      }
    if (i === 1 || i === 2)
      files['timers/' + login + '.json'] = {
        id: 'running-' + i,
        login,
        start: iso(now - i * 1800000),
        description: 'Review notes',
        projectId: 'subject-6',
        tagIds: [],
      }
  }
  return {
    binding,
    people,
    files,
    archives: { 'legacy/archive.bin': 'AQID' },
    messages: [
      {
        workspace: '10001:main',
        id: '61d477f3-0ca3-412f-bbe2-a733663f41ca',
        sender: 'sam',
        recipient: 'you',
        body: 'Shall we review the practice questions together?',
        sent_at: now - 600000,
        expires_at: now + 604200000,
        reply_to: null,
        read_at: null,
      },
    ],
  }
}
