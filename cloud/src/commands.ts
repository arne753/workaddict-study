import {
  completedStudyWeek,
  isWrappedWeekId,
  publishedStudyWeek,
  usesCompletedWrappedSessions,
  wrappedWeekFromId,
} from '../../src/domain/wrappedWeek'
import { PATHS, RepoAdapter } from '../../src/storage/repoAdapter'
import type { ExamChange } from '../../src/domain/exams'
import type { StorageAdapter } from '../../src/storage/types'
import { StorageError } from '../../src/storage/errors'
import { isLogin, isRunningTimer, isTimeEntry } from '../../src/storage/validate'
import { type TimeEntry, type Workspace } from '../../src/domain/types'
import { monthKey } from '../../src/domain/month'
import { check } from './records'
import { type Actor, type Control, conflict, Transaction } from './store'

type Method =
  | 'setRole'
  | 'saveEntry'
  | 'saveEntries'
  | 'deleteEntry'
  | 'startTimer'
  | 'updateTimer'
  | 'stopTimer'
  | 'discardTimer'
  | 'setProjectFavorite'
  | 'setDisplayName'
  | 'recordWrappedViews'
  | 'addFeatureSuggestion'
  | 'setFeatureSuggestionVote'
  | 'closeFeatureSuggestion'
  | 'setTeamTimeZone'
  | 'setMarkAiEntries'
  | 'importData'
  | 'reassignEntries'
  | 'shiftEntries'
  | 'getWrappedAnalytics'
type Command =
  | { [M in Method]: [M, ...Parameters<StorageAdapter[M]>] }[Method]
  | ['changeExam', ExamChange]
  | ['updateWorkspace', Workspace, string]
  | ['getWrappedTrophies', string?]

export async function execute(
  store: Transaction,
  control: Control,
  actor: Actor,
  people: Actor[],
  cmd: Command,
) {
  const priorRecords = new Map<string, number>()
  const adapter = new RepoAdapter(
    store,
    {
      getCurrentUser: async () => actor,
      listCollaborators: async () => people,
      isAdmin: async () => actor.admin,
    },
    { priorRecords, wrappedWorkspaceId: () => JSON.stringify([control.repo_id, control.branch]) },
  )
  check(Array.isArray(cmd))
  await adapter.init()
  if (adapter.readOnly) throw new StorageError('schemaTooNew')
  const known = (login: string) => people.some((p) => p.login === login)
  function target(v: { login: string; timerId: string } | undefined) {
    check(v && isLogin(v.login) && typeof v.timerId === 'string' && v.timerId.length > 0)
    return v
  }
  async function entry(e: TimeEntry, previous?: string, remove = false) {
    check(isTimeEntry(e))
    const path = PATHS.entries(e.login, monthKey(previous ?? e.start))
    const original = (await store.read<TimeEntry[]>(path))?.find((row) => row.id === e.id)
    if (remove || previous !== undefined) {
      if (
        !original ||
        original.start !== (previous ?? e.start) ||
        original.updatedAt !== e.updatedAt
      )
        conflict()
      return { ...original, ...e, stoppedBy: original.stoppedBy }
    }
    if (original || (await store.read<{ id: string }>(PATHS.timer(e.login)))?.id === e.id)
      conflict()
    return { ...e, stoppedBy: undefined }
  }
  switch (cmd[0]) {
    case 'changeExam':
      check(cmd.length === 2)
      return adapter.changeExam(cmd[1])
    case 'getWrappedAnalytics':
      return adapter.getWrappedAnalytics()
    case 'setRole':
      check(known(cmd[1]))
      return adapter.setRole(cmd[1], cmd[2])
    case 'updateWorkspace': {
      const proposed = cmd[1]
      if (store.files.get(PATHS.workspace) !== cmd[2]) conflict()
      const current = await adapter.getWorkspace()
      check(
        Array.isArray(proposed.projects) &&
          current.projects.every((p) => proposed.projects.some((q) => q.id === p.id)),
      )
      const study = proposed.study
      check(!current.study || study)
      for (const project of proposed.projects) {
        const old = current.projects.find((p) => p.id === project.id)
        if (old) Object.assign(project, { ...old, ...project })
        else
          check(
            study &&
              (study.sharedProjectIds.includes(project.id) ||
                study.groups.some((g) => g.projectIds.includes(project.id)) ||
                study.direct.some((d) => d.projectIds.includes(project.id))),
          )
      }
      if (study && current.study) {
        study.groups = study.groups.map((g) => ({
          ...current.study!.groups.find((old) => old.id === g.id),
          ...g,
        }))
        study.direct = study.direct.map((d) => ({
          ...current.study!.direct.find((old) => old.login === d.login),
          ...d,
        }))
        proposed.study = { ...current.study, ...study }
      }
      return adapter.updateWorkspace(() => proposed, 'update', true)
    }
    case 'saveEntry':
      return adapter.saveEntry(await entry(cmd[1], cmd[2] ?? undefined), cmd[2] ?? undefined)
    case 'saveEntries': {
      check(Array.isArray(cmd[1]))
      const entries = []
      for (const value of cmd[1]) entries.push(await entry(value))
      return adapter.saveEntries(entries)
    }
    case 'deleteEntry':
      return adapter.deleteEntry(await entry(cmd[1], undefined, true))
    case 'startTimer': {
      const fields = cmd[1]
      check(
        isRunningTimer({
          ...fields,
          id: 'new',
          login: actor.login,
          start: new Date().toISOString(),
        }),
      )
      // Starting against an unseen timer would stop work on another device.
      const current = await adapter.getTimer()
      if ((current?.id ?? null) !== (cmd[3] ?? null)) conflict()
      return adapter.startTimer(fields, cmd[2] ? new Date(cmd[2]) : new Date())
    }
    case 'updateTimer': {
      const patch = cmd[1]
      check(
        Object.keys(patch).every((k) =>
          ['description', 'projectId', 'tagIds', 'issueRef', 'start'].includes(k),
        ),
      )
      check(typeof cmd[2] === 'string' && cmd[2].length)
      return adapter.updateTimer(patch, cmd[2])
    }
    case 'stopTimer': {
      check(cmd[1] && (cmd[3] == null || typeof cmd[3] === 'string'))
      const opts = cmd[4] ?? {}
      return adapter.stopTimer(new Date(cmd[1]), target(cmd[2]), cmd[3] ?? undefined, opts)
    }
    case 'discardTimer':
      return adapter.discardTimer(target(cmd[1]))
    case 'setProjectFavorite':
      check(typeof cmd[2] === 'boolean')
      return adapter.setProjectFavorite(cmd[1], cmd[2])
    case 'setDisplayName':
      return adapter.setDisplayName(cmd[1], cmd[2] ?? undefined)
    case 'addFeatureSuggestion':
      return adapter.addFeatureSuggestion(cmd[1], cmd[2])
    case 'setFeatureSuggestionVote':
      return adapter.setFeatureSuggestionVote(cmd[1], cmd[2])
    case 'closeFeatureSuggestion':
      return adapter.closeFeatureSuggestion(cmd[1], cmd[2])
    case 'setTeamTimeZone':
      return adapter.setTeamTimeZone(cmd[1])
    case 'setMarkAiEntries':
      check(typeof cmd[1] === 'boolean')
      return adapter.setMarkAiEntries(cmd[1])
    case 'recordWrappedViews':
    case 'getWrappedTrophies': {
      const opening = cmd[0] === 'recordWrappedViews'
      const zone = (await adapter.getWorkspace()).timeZone ?? 'UTC'
      const id = opening ? Object.keys(cmd[1] ?? {})[0] : cmd[1]
      check(id && isWrappedWeekId(id))
      if (!opening && !store.catalog.recoveryWeeks().includes(id)) return null
      const latest = publishedStudyWeek(Date.now(), zone)
      const week = wrappedWeekFromId(id, zone)
      check(week && week.end <= latest.end)
      if (usesCompletedWrappedSessions(id)) {
        if (opening) {
          check(cmd[2] && Object.keys(cmd[1]).length === 1 && Array.isArray(cmd[2].awardIds))
          const prefs = await store.read<{ completedWeekViews?: Record<string, string> }>(
            PATHS.preferences(actor.login),
          )
          if (prefs?.completedWeekViews?.[id]) return prefs.completedWeekViews
        }
        const old = completedStudyWeek(week.start, zone)
        await store.history(old.start, week.end)
        // Match weeklyWrapped.pastHistory: the first partially observed
        // week is ineligible unless a contained session began at midnight.
        const first = await store.db
          .prepare('SELECT min(week) AS monday FROM weekly')
          .first<{ monday: number | null }>()
        const monday = first?.monday ?? week.start
        const boundary = new Date(monday).toISOString()
        const next = completedStudyWeek(monday + 10 * 86400000, zone).end
        const starts = await store.db
          .prepare('SELECT start,finish FROM sessions WHERE start>=? AND start<?')
          .bind(boundary.slice(0, 19), new Date(monday + 1000).toISOString().slice(0, 19))
          .all<{ finish: string; start: string }>()
        const low = starts.results.some(
          (row) =>
            Date.parse(row.start) === monday &&
            Date.parse(row.finish) > monday &&
            Date.parse(row.finish) <= next,
        )
          ? monday
          : next
        const records = await store.db
          .prepare(
            `SELECT login,max(duration) AS ms FROM
          (SELECT login,week,sum(ms) AS duration FROM weekly WHERE week>=? AND week<? GROUP BY week,login) GROUP BY login`,
          )
          .bind(low, week.start)
          .all<{ login: string; ms: number }>()
        for (const row of records.results) priorRecords.set(row.login, row.ms)
      } else {
        check(opening || id === '2026-W51')
        if (!opening) await store.history(Date.UTC(1000, 0), week.end)
        else return adapter.recordWrappedViews(cmd[1], cmd[2] ?? undefined)
      }
      await adapter.listMembers()
      await adapter.listStudyHistory()
      await adapter.listStudyTimers()
      return cmd[0] === 'recordWrappedViews'
        ? adapter.recordWrappedViews(cmd[1], cmd[2] ?? undefined)
        : adapter.getWrappedTrophies(true, undefined, cmd[1] ?? undefined)
    }
    case 'importData':
      if (cmd[3]?.overwrite) throw new StorageError('forbidden')
      return adapter.importData(cmd[1], 'import')
    case 'reassignEntries': {
      if ((await adapter.getAccess()).role !== 'leader') throw new StorageError('forbiddenRole')
      await store.history()
      const opts = cmd[3]
      return adapter.reassignEntries(cmd[1], cmd[2], {
        ...opts,
        before: opts?.before ? new Date(opts.before) : undefined,
      })
    }
    case 'shiftEntries':
      if ((await adapter.getAccess()).role !== 'leader') throw new StorageError('forbiddenRole')
      await store.history()
      return adapter.shiftEntries(
        cmd[1],
        { from: new Date(cmd[2].from), to: new Date(cmd[2].to) },
        cmd[3],
      )
    default:
      throw new StorageError('forbidden')
  }
}
