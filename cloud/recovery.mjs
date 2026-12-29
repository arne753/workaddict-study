// Offline only. Inputs are a frozen, verified private mirror and a separately
// approved identity map. No network, remote lookup, guessed logins or ref push.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ensure, database, bundle, importSql } from './tools.mjs'
const { kind } = await bundle('cloud/src/records.ts')

const format = Buffer.from('workaddict-backup-v1\n')
export function seal(bytes, key) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(format)
  const data = Buffer.concat([cipher.update(bytes), cipher.final()])
  return Buffer.concat([format, iv, cipher.getAuthTag(), data])
}
export function open(bytes, key) {
  const i = format.length
  ensure(bytes.subarray(0, i).equals(format), 'backup format')
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(i, i + 12))
  decipher.setAAD(format)
  decipher.setAuthTag(bytes.subarray(i + 12, i + 28))
  return Buffer.concat([decipher.update(bytes.subarray(i + 28)), decipher.final()])
}
export const save = (file, data) => writeFileSync(file, data, { flag: 'wx', mode: 0o600 })
const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'protocol.allow=never', '-c', 'protocol.file.allow=always', ...args], {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 512 * 1024 * 1024,
  })
const refs = (dir) =>
  git(dir, 'for-each-ref', '--format=%(refname) %(objectname)').toString().trim()
export function protectMirror(source, dir, key, scratch) {
  ensure(
    git(source, 'rev-parse', '--is-shallow-repository').toString().trim() === 'false',
    'shallow history',
  )
  ensure(!existsSync(dir), 'new backup directory required')
  mkdirSync(dir, { mode: 0o700 })
  const archive = join(dir, 'history.enc')
  const baseline = refs(source)
  ensure(baseline, 'empty mirror')
  save(archive, seal(git(source, 'bundle', 'create', '-', '--all'), key))
  ensure(scratch && !existsSync(scratch), 'new encrypted scratch directory required')
  mkdirSync(scratch, { mode: 0o700 })
  const bundlePath = join(scratch, 'restore.bundle')
  save(bundlePath, open(readFileSync(archive), key))
  const restored = join(scratch, 'restore.git')
  git(dir, 'clone', '--mirror', resolve(bundlePath), resolve(restored))
  git(restored, 'fsck', '--full', '--strict')
  ensure(
    baseline === refs(restored) && refs(source) === baseline,
    'mirror changed or restore incomplete',
  )
  return restored
}
// Fail before JSON.parse could silently replace duplicate keys or round IDs.
export function parseRecord(text) {
  const db = database()
  try {
    ensure(
      !db
        .prepare('SELECT 1 FROM json_tree(?) GROUP BY parent,key HAVING count(*)>1 LIMIT 1')
        .bind(text)
        .first(),
      'duplicate JSON key',
    )
    return JSON.parse(text, (_key, value) => {
      if (typeof value === 'number')
        ensure(
          Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value)),
          'unrepresentable number',
        )
      return value
    })
  } finally {
    db.raw.close()
  }
}
function messagingOrigin(binding) {
  ensure(binding.synthetic === 0 || binding.synthetic === 1, 'unrecognized environment')
  return binding.synthetic === 1
    ? 'https://workaddict-study-messaging-sandbox.arne753.workers.dev'
    : 'https://workaddict-study-messaging.arne753.workers.dev'
}
export function checkMessageBinding(db, binding) {
  ensure(
    db.prepare('SELECT service_origin AS origin FROM messaging_binding WHERE singleton=1').first()
      ?.origin === messagingOrigin(binding),
    'wrong messaging origin',
  )
}
export function capture(source, manifest, messageDump) {
  const { binding, people, head } = manifest
  ensure(/^[0-9a-f]{40}$/.test(head) && typeof binding.branch === 'string', 'frozen head required')
  git(source, 'check-ref-format', 'refs/heads/' + binding.branch)
  ensure(
    git(source, 'rev-parse', 'refs/heads/' + binding.branch)
      .toString()
      .trim() === head,
    'head mismatch',
  )
  const tree = git(source, 'ls-tree', '-rz', '--full-tree', head)
  const files = Object.create(null),
    archives = Object.create(null)
  const decoder = new TextDecoder('utf-8', { fatal: true })
  for (const record of decoder.decode(tree).split('\0').filter(Boolean)) {
    const match = /^100(?:644|755) blob ([a-f0-9]{40})\t([\s\S]+)$/.exec(record)
    ensure(match, 'unsupported link, submodule or object')
    const [, oid, path] = match
    const bytes = git(source, 'cat-file', 'blob', oid)
    if (kind(path) === 'archive') {
      ensure(
        !/^(entries|timers|preferences|wrapped)\//i.test(path) && !/\.json$/i.test(path),
        'unclassified record: review before continuing',
      )
      archives[path] = bytes.toString('base64')
    } else {
      const data = parseRecord(decoder.decode(bytes))
      files[path] = data
    }
  }
  const db = database()
  db.raw.exec(messageDump)
  checkMessageBinding(db, binding)
  const workspace = binding.repo_id + ':' + binding.branch
  ensure(
    !db.prepare('SELECT 1 FROM messages WHERE workspace<>? LIMIT 1').bind(workspace).first(),
    'unexpected messaging workspace',
  )
  const messages = db
    .prepare('SELECT * FROM messages ORDER BY id')
    .all()
    .results.map((row) => ({ ...row }))
  db.raw.close()
  return { binding, people, files: { ...files }, archives: { ...archives }, messages }
}

// Produce a reviewable tree plus the independent messaging and membership
// snapshot. Never write into a checkout, alter a branch, or replace a target.
export function rollbackTree(snapshot, dir) {
  ensure(!existsSync(dir), 'new recovery directory required')
  mkdirSync(dir, { mode: 0o700 })
  const tree = join(dir, 'tree')
  for (const [path, value] of [
    ...Object.entries(snapshot.files),
    ...Object.entries(snapshot.archives),
  ]) {
    ensure(
      path
        .split('/')
        .every(
          (part) =>
            part &&
            !/[\\:\x00-\x1f]/.test(part) &&
            !/^(?:\.{1,2}|\.git)$/i.test(part) &&
            !/[. ]$/.test(part),
        ),
      'unsafe path',
    )
    const location = join(tree, path)
    mkdirSync(join(location, '..'), { recursive: true, mode: 0o700 })
    save(
      location,
      Object.hasOwn(snapshot.files, path)
        ? JSON.stringify(value, null, 2) + '\n'
        : Buffer.from(value, 'base64'),
    )
  }
  // A fresh messaging database can be restored without touching the old one.
  const statements = importSql(snapshot)
    .split('\n')
    .filter((s) => s.startsWith('INSERT OR IGNORE INTO messages '))
  ensure(statements.length === snapshot.messages.length, 'incomplete message export')
  const sql = [
    readFileSync('messaging/migrations/0001_messages.sql', 'utf8'),
    readFileSync('messaging/migrations/0002_binding.sql', 'utf8'),
    "INSERT INTO messaging_binding VALUES(1,'" + messagingOrigin(snapshot.binding) + "');",
    ...statements,
  ].join('\n')
  const inbox = database()
  inbox.raw.exec(sql)
  checkMessageBinding(inbox, snapshot.binding)
  ensure(
    inbox.prepare('SELECT count(*) n FROM messages').first().n === snapshot.messages.length,
    'message restore',
  )
  inbox.raw.close()
  save(join(dir, 'messages.sql'), sql)
  save(
    join(dir, 'membership-and-messages.json'),
    JSON.stringify({
      binding: snapshot.binding,
      people: snapshot.people,
      messages: snapshot.messages,
    }),
  )
}
