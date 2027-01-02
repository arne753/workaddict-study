import { schedule } from './exams'
import type { Collaborator, FileStore } from '../../src/storage/types'
import { gitBlobSha } from '../../src/storage/github/githubStore'
import { ColdMonths, type LocalSql } from './cold'
import { weekChanges } from './weeks'
import { monthKey } from '../../src/domain/month'
import type { TimeEntry, Workspace } from '../../src/domain/types'
import { StorageError } from '../../src/storage/errors'
import {
  type Change,
  type DB,
  type Document,
  type Part,
  type Row,
  asEntry,
  changes,
  check,
  expand,
  json,
  statement,
} from './records'

export type Control = {
  revision: number
  service: string
  app: string
  synthetic: number
  repo_id: number
  repo: string
  branch: string
  phase: string
}
export type Actor = Collaborator & { account: string }
export async function roster(db: DB): Promise<Actor[]> {
  const { results } = await db.prepare('SELECT * FROM people WHERE enabled=1').all<Row>()
  return results.map((r) => ({
    ...JSON.parse(String(r.extra)),
    login: r.login,
    admin: !!r.admin,
    account: r.account,
  }))
}
export function conflict(): never {
  throw new StorageError('conflict')
}

// One warm manifest per workspace DO. Every request first checks D1's current
// revision, so object eviction and lost notifications are harmless.
function version(part: Part) {
  return part.kind === 'sessions' && part.extra?.length === 40 ? part.extra : String(part.revision)
}
export class Catalog {
  readonly verified = new Set<string>()
  private cold?: ColdMonths
  // Bound memory independently of the size of the archive. One cold browser
  // can populate recent months for other devices without rewriting SQLite.
  private recent = new Map<string, { version: string; rows: TimeEntry[]; size: number }>()
  private size = 0
  private remember(path: string, version: string, rows: TimeEntry[]) {
    if (this.cold?.eligible(path, version)) return
    const size = json(rows).length
    if (size > 150000) return
    const previous = this.recent.get(path)
    if (previous) this.size -= previous.size
    this.size += size
    this.recent.set(path, { version, rows, size })
    while (this.size > 5000000 || this.recent.size > 480) {
      const oldest = this.recent.keys().next().value!
      this.size -= this.recent.get(oldest)!.size
      this.recent.delete(oldest)
    }
  }
  constructor(sql?: LocalSql) {
    if (sql) this.cold = new ColdMonths(sql)
  }
  revision = 0
  docs = new Map<string, Document>()
  async refresh(db: DB, revision: number) {
    if (revision === this.revision) return
    if (revision < this.revision) {
      this.docs.clear()
      this.revision = 0
    }
    const { results } = await db
      .prepare('SELECT * FROM parts WHERE revision>?')
      .bind(this.revision)
      .all<Part>()
    if (results.some((p) => ['workspace', 'roles', 'sessions'].includes(p.kind)))
      this.verified.clear()
    const small = await expand(
      db,
      results.filter((p) => p.kind !== 'sessions' && p.extra !== null),
    )
    for (const part of results) {
      if (part.kind === 'sessions' && this.revision) this.cold?.forget(part.path)
      this.docs.set(part.path, { part, data: undefined })
    }
    for (const doc of small) this.docs.set(doc.part.path, doc)
    this.revision = revision
  }
  recoveryWeeks() {
    const weeks = new Set<string>()
    for (const { part, data } of this.docs.values())
      if (part.kind === 'preferences' && data) {
        const views = data as { wrappedViews?: object; completedWeekViews?: object }
        for (const id of Object.keys(views.completedWeekViews ?? {})) weeks.add(id)
        if (Object.hasOwn(views.wrappedViews ?? {}, '2026-W51')) weeks.add('2026-W51')
      }
    return [...weeks]
  }
  sync(since: number, login: string) {
    const files = []
    if (since === this.revision) return { revision: this.revision, files: [] }
    for (const [path, { part, data }] of this.docs) {
      if (part.revision <= since) continue
      const privateFile =
        part.kind === 'preferences' && path !== `preferences/${login.toLowerCase()}.json`
      files.push([path, part.extra === null ? null : version(part), privateFile ? {} : data])
    }
    return { revision: this.revision, files, recovery: this.recoveryWeeks() }
  }
  async page(db: DB, keys: [string, string][], cursor: [string, number] = ['', -1]) {
    check(
      Array.isArray(keys) &&
        keys.length > 0 &&
        keys.length <= 8000 &&
        Array.isArray(cursor) &&
        typeof cursor[0] === 'string' &&
        Number.isInteger(cursor[1]),
    )
    const paths = keys.map(([path, expected]) => {
      const part = this.docs.get(path)?.part
      if (!part || part.kind !== 'sessions' || part.extra === null || version(part) !== expected)
        conflict()
      return path
    })
    const limit = 1200
    const remaining = [...new Set(paths)]
      .filter(
        (path) => path > cursor[0] || (path === cursor[0] && cursor[1] !== Number.MAX_SAFE_INTEGER),
      )
      .sort()
    const batch = remaining.slice(0, 40)
    const versions = new Map(batch.map((path) => [path, version(this.docs.get(path)!.part)]))
    const cached = (await this.cold?.read(versions)) ?? new Map<string, TimeEntry[]>()
    for (const [path, v] of versions) {
      const hit = this.recent.get(path)
      if (hit?.version === v) cached.set(path, hit.rows)
    }
    const missing = batch.filter((path) => !cached.has(path))
    const rows = missing.length
      ? (
          await db
            .prepare(
              `SELECT * FROM sessions INDEXED BY partition_order
      WHERE path IN (SELECT value FROM json_each(?)) AND (path,ordinal)>(?,?) ORDER BY path,ordinal LIMIT ?`,
            )
            .bind(json(missing), cursor[0], cursor[1], limit + 1)
            .all<Row>()
        ).results
      : []
    const loaded = new Map<string, TimeEntry[]>()
    for (const row of rows) {
      const path = String(row.path)
      if (!loaded.has(path)) loaded.set(path, [])
      loaded.get(path)!.push(asEntry(row))
    }
    const entries: TimeEntry[] = []
    const writes = []
    let next: [string, number] | null = null
    for (const path of batch) {
      const offset = path === cursor[0] ? cursor[1] + 1 : 0
      const part = cached.get(path)?.slice(offset) ?? loaded.get(path) ?? []
      const capacity = limit - entries.length
      if (part.length > capacity) {
        entries.push(...part.slice(0, capacity))
        next = [path, offset + capacity - 1]
        break
      }
      entries.push(...part)
      if (!offset && !cached.has(path)) {
        this.remember(path, versions.get(path)!, part)
        if (this.cold) writes.push(this.cold.save(path, versions.get(path)!, part))
      }
      if (path === batch.at(-1) && remaining.length > batch.length)
        next = [path, Number.MAX_SAFE_INTEGER]
    }
    await Promise.all(writes)
    return { entries, next }
  }
}

// A command runs against one D1 revision. Stage the adapter's writes in a
// private overlay (including stop+start), then publish them in ONE batch.
export class Transaction implements FileStore {
  readonly files = new Map<string, string>()
  readonly pending = new Map<string, unknown>()
  readonly examSchedule: FileStore['examSchedule']
  examChange?: Change
  readonly stream: [string, string | null, unknown][] = []
  // Encode the smallest contiguous replacement in a changed month. The
  // client may apply it only to the exact preceding version and revision.
  private splice(path: string, before: TimeEntry[], after: TimeEntry[]) {
    const old = this.catalog.docs.get(path)?.part
    let first = 0,
      tail = 0
    while (
      first < before.length &&
      first < after.length &&
      json(before[first]) === json(after[first])
    )
      first++
    while (
      tail < Math.min(before.length, after.length) - first &&
      json(before.at(-tail - 1)) === json(after.at(-tail - 1))
    )
      tail++
    return {
      base: old && old.extra !== null ? version(old) : null,
      first,
      remove: before.length - first - tail,
      add: after.slice(first, after.length - tail),
    }
  }
  readonly loaded = new Map<string, unknown>()
  constructor(
    readonly db: DB,
    readonly catalog: Catalog,
    account: string,
  ) {
    this.examSchedule = {
      list: () => schedule(db, account),
      stage: (before, after) => {
        if (after) {
          this.examChange = before
            ? {
                sql: 'UPDATE exams SET day=?,project=? WHERE account=? AND id=?',
                args: [after.date, after.projectId, account, before.id],
              }
            : {
                sql: 'INSERT INTO exams(account,id,project,day) VALUES(?,?,?,?)',
                args: [account, after.id, after.projectId, after.date],
              }
        } else if (before) {
          this.examChange = {
            sql: 'DELETE FROM exams WHERE account=? AND id=?',
            args: [account, before.id],
          }
        }
      },
    }
    for (const [path, { part, data }] of catalog.docs)
      if (part.extra !== null) {
        this.files.set(path, version(part))
        if (part.kind !== 'sessions') this.loaded.set(path, data)
      }
  }
  async history(from?: number, until?: number) {
    if (from !== undefined && until !== undefined) {
      const first = monthKey(new Date(from)),
        last = monthKey(new Date(until - 1))
      for (const path of this.files.keys())
        if (path.startsWith('entries/')) {
          const key = path.split('/')[2]!.slice(0, 7)
          if (key < first || key > last) this.files.delete(path)
        }
    }
    const keys = [...this.files].filter(([path]) => path.startsWith('entries/'))
    if (!keys.length) return
    for (const [path] of keys) this.loaded.set(path, [])
    let cursor: [string, number] | undefined
    do {
      const page = await this.catalog.page(this.db, keys, cursor)
      for (const entry of page.entries) {
        const path = `entries/${entry.login}/${monthKey(entry.start)}.json`
        ;(this.loaded.get(path) as TimeEntry[]).push(entry)
      }
      cursor = page.next ?? undefined
    } while (cursor)
  }
  async listFiles() {
    return new Map(this.files)
  }
  invalidate() {}
  private async original(path: string) {
    if (this.loaded.has(path)) return this.loaded.get(path)
    if (this.catalog.docs.get(path)?.part.extra == null) return undefined
    const { results } = await this.db
      .prepare('SELECT * FROM sessions WHERE path=? ORDER BY ordinal')
      .bind(path)
      .all<Row>()
    this.loaded.set(path, results.map(asEntry))
    return this.loaded.get(path)
  }
  async read<T>(path: string): Promise<T | null> {
    const value = this.pending.has(path) ? this.pending.get(path) : await this.original(path)
    return (value ?? null) as T | null
  }
  private stage(path: string, value: unknown) {
    this.pending.set(path, value)
    if (value === undefined) this.files.delete(path)
    else this.files.set(path, String(this.catalog.revision + 1))
  }
  async write<T>(
    path: string,
    fn: (v: T | null) => T,
    _message: string,
    commit?: (version: string) => void,
  ) {
    const value = fn(await this.read<T>(path))
    this.stage(path, value)
    commit?.(String(this.catalog.revision + 1))
    return value
  }
  async writeMany(
    writes: Map<string, unknown>,
    _message: string,
    prepare?: Parameters<FileStore['writeMany']>[2],
  ) {
    const removed = await prepare?.(() => this.listFiles())
    for (const path of removed ?? []) this.stage(path, undefined)
    for (const [path, value] of writes) this.stage(path, value)
  }
  async commit(actor: Actor, operation: string, fingerprint: string, result: unknown) {
    const { db, catalog } = this
    const updates: Change[] = this.examChange ? [this.examChange] : []
    const oldZone = (this.loaded.get('workspace.json') as Workspace)?.timeZone ?? 'UTC'
    const zone = (await this.read<Workspace>('workspace.json'))?.timeZone ?? 'UTC'
    if (oldZone !== zone) {
      await this.history()
      for (const [path, value] of this.loaded)
        if (path.startsWith('entries/') && !this.pending.has(path)) {
          updates.push(
            ...weekChanges(path, value as TimeEntry[], value as TimeEntry[], zone, oldZone),
          )
        }
    }
    for (const [path, value] of this.pending) {
      const previous = await this.original(path)
      if (json(previous) === json(value)) continue
      // Retain extension keys even where an older codec only encodes known fields.
      const next =
        path === 'roles.json' && value ? { ...(previous as object), ...(value as object) } : value
      const rows = changes(path, previous, next, catalog.revision + 1)
      if (path.startsWith('entries/')) {
        const entries = (next ?? []) as TimeEntry[]
        const header = rows.find((row) => row.sql.startsWith('INSERT INTO parts'))!
        if (next !== undefined)
          header.args[2] = await gitBlobSha(
            json(
              entries.map((e) =>
                Object.fromEntries(
                  Object.entries(e).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
                ),
              ),
            ),
          )
        this.stream.push([
          path,
          next === undefined ? null : String(header.args[2]),
          this.splice(path, (previous ?? []) as TimeEntry[], entries),
        ])
        updates.push(
          ...rows,
          ...weekChanges(path, (previous ?? []) as TimeEntry[], entries, zone, oldZone),
        )
      } else {
        if (path.startsWith('timers/'))
          this.stream.push([path, next === undefined ? null : String(catalog.revision + 1), next])
        updates.push(...rows)
      }
    }
    if (!updates.length) return false
    // A failed guard violates CHECK(revision>0), rolling back the whole D1 batch.
    const guard = db
      .prepare(
        `UPDATE control SET revision=CASE WHEN revision=? AND phase='live'
      AND EXISTS(SELECT 1 FROM people WHERE account=? AND enabled=1 AND admin=? AND login=?)
      THEN revision+1 ELSE 0 END WHERE singleton=1`,
      )
      .bind(catalog.revision, actor.account, Number(actor.admin), actor.login)
    const receipt = db
      .prepare('INSERT INTO receipts VALUES(?,?,?,?,?)')
      .bind(operation, actor.account, fingerprint, json(result ?? null), Date.now() + 86400000)
    const remove = updates.filter((c) => c.sql.startsWith('DELETE'))
    const write = updates.filter((c) => !c.sql.startsWith('DELETE'))
    await db.batch([guard, ...[...remove, ...write].map((c) => statement(db, c)), receipt])
    return true
  }
}
