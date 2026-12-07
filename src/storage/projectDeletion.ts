import { newId } from '../domain/ids'
import { durationMs } from '../domain/time'
import type { TimeEntry } from '../domain/types'
import { StorageError } from './errors'
import type { FileStore, ProjectDeletionPreview } from './types'
import { entriesCodec, isLogin, ownerOfPath, timerCodec, workspaceCodec, type Codec } from './validate'

const entryFile = (path: string) => /^entries\/[^/]+\/\d{4}-\d{2}\.json$/.test(path) && isLogin(ownerOfPath(path))
const timerFile = (path: string) => /^timers\/[^/]+\.json$/.test(path) && isLogin(ownerOfPath(path))
const preferenceFile = (path: string) => /^preferences\/[^/]+\.json$/.test(path) && isLogin(path.slice('preferences/'.length, -'.json'.length))
const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : undefined

export function referencesDeletedProject(path: string, value: unknown, deleted: ReadonlySet<string>) {
  const removed = (id: unknown) => typeof id === 'string' && deleted.has(id)
  const contains = (list: unknown, match = removed) => Array.isArray(list) && list.some(match)
  if (entryFile(path)) return contains(value, (entry) => removed(record(entry)?.projectId))
  if (timerFile(path)) return removed(record(value)?.projectId)
  if (preferenceFile(path)) return contains(record(value)?.favoriteProjectIds)
  if (path !== 'workspace.json') return false
  const workspace = record(value)
  const study = record(workspace?.study)
  const hasGrant = (grant: unknown) => contains(record(grant)?.projectIds)
  return contains(workspace?.projects, (project) => removed(record(project)?.id)) ||
    contains(study?.sharedProjectIds) || contains(study?.groups, hasGrant) || contains(study?.direct, hasGrant)
}

export function sameProjectDeletionSnapshot(current: Map<string, string>, expected: Map<string, string>) {
  return current.size === expected.size && [...expected].every(([path, version]) => current.get(path) === version)
}

export async function planProjectDeletion(store: FileStore, ids: readonly string[]) {
  const selected = new Set(ids)
  if (!selected.size) throw new StorageError('invalid')
  const snapshot = await store.listFiles()
  const writes = new Map<string, unknown>()
  async function decode<Value, Rest>(path: string, codec: Codec<Value, Rest>) {
    const data = codec.decode(await store.read<unknown>(path, snapshot), path)
    if (data.unreadable || data.issues) throw new StorageError('corruptData', undefined, { path })
    return data
  }
  const workspace = await decode('workspace.json', workspaceCodec)
  const projects = workspace.value.projects.filter(({ id }) => selected.has(id)).map(({ id, name }) => ({ id, name }))
  if (projects.length !== selected.size) throw new StorageError('conflict')
  const keep = (projectIds: string[]) => projectIds.filter((id) => !selected.has(id))
  const study = workspace.value.study
  writes.set('workspace.json', workspaceCodec.encode({ ...workspace.value,
    projects: workspace.value.projects.filter(({ id }) => !selected.has(id)),
    ...(study ? { study: { ...study, sharedProjectIds: keep(study.sharedProjectIds),
      groups: study.groups.map((group) => ({ ...group, projectIds: keep(group.projectIds) })),
      direct: study.direct.map((grant) => ({ ...grant, projectIds: keep(grant.projectIds) })),
    } } : {}),
  }, workspace.rest))

  const pickedEntries = new Map<string, TimeEntry>()
  const unrelated = new Set<string>()
  const members = new Set<string>()
  const timers: ProjectDeletionPreview['timers'] = []
  let entryCount = 0, first = Infinity, last = -Infinity
  await Promise.all([...snapshot.keys()].map(async (path) => {
    if (entryFile(path)) {
      const entries = await decode(path, entriesCodec)
      const remaining = entries.value.filter((entry) => {
        if (entry.projectId === null || !selected.has(entry.projectId)) {
          unrelated.add(entry.id)
          return true
        }
        entryCount++
        first = Math.min(first, Date.parse(entry.start))
        last = Math.max(last, Date.parse(entry.end))
        members.add(entry.login.toLowerCase())
        const previous = pickedEntries.get(entry.id)
        if (!previous || previous.updatedAt < entry.updatedAt) pickedEntries.set(entry.id, entry)
        return false
      })
      if (remaining.length !== entries.value.length) writes.set(path, entriesCodec.encode(remaining, entries.rest))
    } else if (timerFile(path)) {
      const { value: timer } = await decode(path, timerCodec)
      if (timer?.projectId && selected.has(timer.projectId)) {
        timers.push({ login: timer.login, projectId: timer.projectId, start: timer.start })
      }
    } else if (preferenceFile(path)) {
      const raw = await store.read<Record<string, unknown>>(path, snapshot)
      if (raw && Array.isArray(raw.favoriteProjectIds)) {
        const filtered = raw.favoriteProjectIds.filter((id: unknown) => typeof id !== 'string' || !selected.has(id))
        if (filtered.length !== raw.favoriteProjectIds.length) writes.set(path, { ...raw, favoriteProjectIds: filtered })
      } else if (raw !== null && (typeof raw !== 'object' || Array.isArray(raw) || 'favoriteProjectIds' in raw)) {
        throw new StorageError('corruptData', undefined, { path })
      }
    }
  }))
  if ([...pickedEntries.keys()].some((id) => unrelated.has(id))) throw new StorageError('corruptData')
  const preview: ProjectDeletionPreview = { id: newId(), projects, entryCount, sessionCount: pickedEntries.size,
    memberCount: members.size, durationMs: [...pickedEntries.values()].reduce((sum, entry) => sum + durationMs(entry.start, entry.end), 0),
    ...(entryCount ? { dateRange: { first: new Date(first).toISOString(), last: new Date(last).toISOString() } } : {}),
    timers: timers.sort((firstTimer, secondTimer) => firstTimer.login.localeCompare(secondTimer.login)),
    isolated: Boolean(store.commitIsolatedProjectDeletion),
  }
  return { preview, snapshot, writes }
}
