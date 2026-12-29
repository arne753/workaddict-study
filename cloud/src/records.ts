import type { TimeEntry, RunningTimer, Workspace, RolesFile } from '../../src/domain/types'
import type { FeatureSuggestion } from '../../src/domain/featureSuggestions'
import type { Statement } from '../../messaging-core'
import { StorageError } from '../../src/storage/errors'
import {
  projectFavoritesCodec,
  isObject,
  entriesCodec,
  timerCodec,
  workspaceCodec,
  rolesCodec,
  featureSuggestionsCodec,
  metaCodec,
  decodeWrappedAwardFile,
  decodeCompletedWeekViews,
  decodeWrappedViews,
} from '../../src/storage/validate'
import { monthKey } from '../../src/domain/month'

export interface DB {
  prepare(sql: string): Statement
  batch(statements: Statement[]): Promise<{ results: unknown[] }[]>
}
export type Scalar = string | number | null
export type Row = Record<string, Scalar>
export type Change = { sql: string; args: Scalar[] }
export type Part = { path: string; revision: number; kind: string; extra: string | null }
export type Document = { part: Part; data: unknown }
export const json = JSON.stringify
export function check(value: unknown): asserts value {
  if (!value) throw new StorageError('invalid')
}
export function kind(path: string) {
  if (/^entries\/[.\da-z-]+\/\d{4}-\d{2}\.json$/i.test(path)) return 'sessions'
  if (/^timers\/[.\da-z-]+\.json$/i.test(path)) return 'timers'
  if (/^preferences\/[\da-z-]+\.json$/i.test(path)) return 'preferences'
  switch (path) {
    case 'tracker.json':
      return 'meta'
    case 'workspace.json':
      return 'workspace'
    case 'roles.json':
      return 'roles'
    case 'wrapped/awards.json':
      return 'awards'
    case 'suggestions.json':
      return 'suggestions'
    case 'preferences/workspace/display-names.json':
      return 'names'
    default:
      return 'archive'
  }
}
function validate(path: string, data: unknown) {
  const type = kind(path)
  const codec = {
    sessions: entriesCodec,
    timers: timerCodec,
    workspace: workspaceCodec,
    roles: rolesCodec,
    suggestions: featureSuggestionsCodec,
    meta: metaCodec,
    preferences: null,
    names: null,
    awards: null,
    archive: null,
  }[type]
  if (codec) {
    const decoded = codec.decode(data, path)
    check(!decoded.unreadable && !decoded.issues)
  }
  if (type === 'names')
    check(isObject(data) && (!Object.hasOwn(data, 'names') || isObject(data.names)))
  if (type === 'awards') check(decodeWrappedAwardFile(data))
  if (type === 'preferences') {
    check(data && typeof data === 'object' && !Array.isArray(data))
    const { wrappedViews, completedWeekViews } = data as Record<string, unknown>
    check(decodeWrappedViews(wrappedViews) && decodeCompletedWeekViews(completedWeekViews))
    check(!projectFavoritesCodec.decode(data, path).unreadable)
  }
  check(type !== 'archive')
  return type
}

export function asEntry(row: Row): TimeEntry {
  return {
    ...JSON.parse(String(row.extra)),
    id: row.id,
    login: row.login,
    start: row.start,
    end: row.finish,
    projectId: row.project,
    description: row.description,
    createdAt: row.created,
    updatedAt: row.updated,
    tagIds: JSON.parse(String(row.tags)),
  }
}
export function insert(table: string, row: Row, replace = false): Change {
  const keys = Object.keys(row)
  check(keys.every((key) => /^[a-z_]+$/.test(key)))
  return {
    sql: `INSERT ${replace ? 'OR REPLACE ' : ''}INTO ${table} (${keys.join()}) VALUES (${keys.map(() => '?').join()})`,
    args: Object.values(row),
  }
}
export function statement(db: DB, c: Change) {
  return db.prepare(c.sql).bind(...c.args)
}
type Relation = Record<string, Row[]>
type Dict = Record<string, unknown>

// Preserve the exact absence, ordering and empty containers of optional fields.
// Unknown properties remain with the record they extend.
function separate(path: string, type: string, data: unknown): { base: unknown; rows: Relation } {
  const rows: Relation = {}
  function add(table: string, values: Row) {
    ;(rows[table] ??= []).push({ path, ...values })
  }
  function links(kind: string, subject: string, targets: string[]) {
    targets.forEach((target, ordinal) => add('links', { kind, subject, ordinal, target }))
    return []
  }
  if (type === 'sessions') return { base: [], rows }
  const base = structuredClone(data) as Dict
  if (type === 'timers' && data) {
    const {
      login,
      id,
      start,
      projectId: project,
      description,
      tagIds,
      ...extra
    } = data as RunningTimer
    add('timers', {
      login,
      id,
      start,
      project,
      description,
      tags: json(tagIds),
      extra: json(extra),
    })
    return { base: {}, rows }
  }
  if (type === 'workspace') {
    const w = base as unknown as Workspace
    w.projects?.forEach(({ id, name, archived, ...extra }, ordinal) =>
      add('projects', { id, name, ordinal, archived: Number(archived), extra: json(extra) }),
    )
    if (w.projects) w.projects = []
    if (w.study) {
      w.study.groups.forEach(({ id, name, members, projectIds, ...extra }, ordinal) => {
        add('groups_study', { id, name, ordinal, extra: json(extra) })
        links('membership', id, members)
        links('groupProject', id, projectIds)
      })
      w.study.groups = []
      w.study.sharedProjectIds = links('shared', '', w.study.sharedProjectIds)
      w.study.direct.forEach((d, i) => {
        d.projectIds = links('direct', String(i), d.projectIds)
      })
    }
  }
  if (type === 'roles' && base.roles) {
    for (const [login, role] of Object.entries((data as RolesFile).roles))
      add('roles', { login, role })
    base.roles = {}
  }
  if (type === 'preferences') {
    if (base.favoriteProjectIds)
      base.favoriteProjectIds = links('favorite', '', base.favoriteProjectIds as string[])
    for (const rule of ['wrappedViews', 'completedWeekViews'])
      if (base[rule]) {
        for (const [week, opened] of Object.entries(base[rule] as Record<string, string | null>))
          add('openings', { rule, week, opened })
        base[rule] = {}
      }
  }
  if (type === 'awards') {
    for (const rule of ['weeks', 'completedWeekAwards']) {
      const weeks = base[rule] as Record<string, Record<string, string[]>>
      for (const [week, winners] of Object.entries(weeks ?? {})) {
        check(winners && typeof winners === 'object' && !Array.isArray(winners))
        for (const [login, list] of Object.entries(winners)) {
          check(Array.isArray(list))
          list.forEach((category, ordinal) =>
            add('awards', { rule, week, login, ordinal, category }),
          )
          winners[login] = []
        }
      }
    }
  }
  if (type === 'suggestions') {
    ;(base.active as FeatureSuggestion[]).forEach(
      ({ id, name, description, createdAt: created, author, votes, ...extra }, ordinal) => {
        add('suggestions', { id, author, created, name, description, ordinal, extra: json(extra) })
        for (const [login, reaction] of Object.entries(votes))
          add('votes', { suggestion: id, login, reaction })
      },
    )
    base.active = []
  }
  return { base, rows }
}

export function combine(part: Part, rows: Relation) {
  const base = JSON.parse(part.extra!)
  const links = (kind: string, subject = '') =>
    (rows.links ?? []).filter((r) => r.kind === kind && r.subject === subject).map((r) => r.target)
  switch (part.kind) {
    case 'timers': {
      const r = rows.timers?.[0]
      if (r)
        return {
          ...JSON.parse(String(r.extra)),
          login: r.login,
          id: r.id,
          start: r.start,
          projectId: r.project,
          description: r.description,
          tagIds: JSON.parse(String(r.tags)),
        }
      break
    }
    case 'workspace':
      if (base.projects)
        base.projects = (rows.projects ?? []).map((r) => ({
          ...JSON.parse(String(r.extra)),
          id: r.id,
          name: r.name,
          archived: !!r.archived,
        }))
      if (base.study) {
        base.study.groups = (rows.groups_study ?? []).map((r) => ({
          ...JSON.parse(String(r.extra)),
          id: r.id,
          name: r.name,
          members: links('membership', String(r.id)),
          projectIds: links('groupProject', String(r.id)),
        }))
        base.study.sharedProjectIds = links('shared')
        base.study.direct.forEach((d: Dict, i: number) => {
          d.projectIds = links('direct', String(i))
        })
      }
      break
    case 'roles':
      if (base.roles)
        base.roles = Object.fromEntries((rows.roles ?? []).map((r) => [r.login, r.role]))
      break
    case 'preferences':
      if (base.favoriteProjectIds) base.favoriteProjectIds = links('favorite')
      for (const r of rows.openings ?? []) base[String(r.rule)][String(r.week)] = r.opened
      break
    case 'awards':
      for (const r of rows.awards ?? [])
        base[String(r.rule)][String(r.week)][String(r.login)].push(r.category)
      break
    case 'suggestions':
      base.active = (rows.suggestions ?? []).map((r) => ({
        ...JSON.parse(String(r.extra)),
        id: r.id,
        name: r.name,
        author: r.author,
        createdAt: r.created,
        description: r.description,
        votes: Object.fromEntries(
          (rows.votes ?? []).filter((v) => v.suggestion === r.id).map((v) => [v.login, v.reaction]),
        ),
      }))
  }
  return base
}
const related: Record<string, string[]> = {
  workspace: ['projects', 'groups_study', 'links'],
  roles: ['roles'],
  timers: ['timers'],
  preferences: ['links', 'openings'],
  awards: ['awards'],
  suggestions: ['suggestions', 'votes'],
}
export async function expand(db: DB, parts: Part[]): Promise<Document[]> {
  const tables = [...new Set(parts.flatMap((p) => related[p.kind] ?? []))]
  const grouped = new Map<string, Relation>()
  const results = tables.length
    ? await db.batch(
        tables.map((table) =>
          db
            .prepare(
              `SELECT * FROM ${table} WHERE path IN (SELECT value FROM json_each(?))` +
                (['roles', 'timers', 'openings', 'votes'].includes(table)
                  ? ''
                  : ' ORDER BY ordinal'),
            )
            .bind(json(parts.filter((p) => related[p.kind]?.includes(table)).map((p) => p.path))),
        ),
      )
    : []
  results.forEach(({ results }, i) => {
    for (const row of results as Row[]) {
      const path = String(row.path)
      if (!grouped.has(path)) grouped.set(path, {})
      ;(grouped.get(path)![tables[i]!] ??= []).push(row)
    }
  })
  return parts.map((part) => ({ part, data: combine(part, grouped.get(part.path) ?? {}) }))
}

// Compare at row granularity. Appending a session must not rewrite a month.
export function changes(
  path: string,
  previous: unknown,
  data: unknown,
  revision: number,
): Change[] {
  const type = data === undefined ? kind(path) : validate(path, data)
  const before = previous === undefined ? {} : separate(path, type, previous).rows
  const { base, rows } =
    data === undefined ? { base: null, rows: {} as Relation } : separate(path, type, data)
  const updates: Change[] = [
    {
      sql: 'INSERT INTO parts(path,revision,extra,kind) VALUES(?,?,?,?) ON CONFLICT(path) DO UPDATE SET revision=excluded.revision,extra=excluded.extra',
      args: [path, revision, data === undefined ? null : json(base), type],
    },
  ]
  if (type === 'sessions') {
    const old = new Map(((previous ?? []) as TimeEntry[]).map((e, i) => [e.id, { e, i }]))
    const seen = new Set<string>()
    ;((data ?? []) as TimeEntry[]).forEach((e, ordinal) => {
      check(!seen.has(e.id) && path === `entries/${e.login}/${monthKey(e.start)}.json`)
      seen.add(e.id)
      const prior = old.get(e.id)
      old.delete(e.id)
      if (prior?.i === ordinal && json(prior.e) === json(e)) return
      const {
        id,
        login,
        start,
        end: finish,
        description,
        projectId: project,
        createdAt: created,
        updatedAt: updated,
        tagIds,
        ...extra
      } = e
      const change = insert('sessions', {
        login,
        id,
        path,
        ordinal,
        start,
        finish,
        description,
        project,
        created,
        updated,
        tags: json(tagIds),
        extra: json(extra),
      })
      if (prior)
        change.sql +=
          ' ON CONFLICT(login,id) DO UPDATE SET ordinal=excluded.ordinal,start=excluded.start,finish=excluded.finish,description=excluded.description,project=excluded.project,created=excluded.created,updated=excluded.updated,tags=excluded.tags,extra=excluded.extra'
      updates.push(change)
    })
    for (const { e } of old.values())
      updates.unshift({
        sql: 'DELETE FROM sessions WHERE login=? AND id=? AND path=?',
        args: [e.login, e.id, path],
      })
  }
  for (const table of new Set([...Object.keys(before), ...Object.keys(rows)])) {
    const old = before[table] ?? [],
      next = rows[table] ?? []
    const incoming = new Set(next.map((r) => json(r))),
      existing = new Set(old.map((r) => json(r)))
    for (const row of old)
      if (!incoming.has(json(row)))
        updates.push({
          sql: `DELETE FROM ${table} WHERE ${Object.keys(row)
            .map((k) => k + ' IS ?')
            .join(' AND ')}`,
          args: Object.values(row),
        })
    for (const row of next) if (!existing.has(json(row))) updates.push(insert(table, row))
  }
  return updates
}
