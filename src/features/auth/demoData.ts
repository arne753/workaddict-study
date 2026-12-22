import { addDays, setHours, setMinutes, startOfDay } from 'date-fns'
import { monthKey } from '../../domain/month'
import type { FeatureSuggestion } from '../../domain/featureSuggestions'
import { publishedStudyWeek, wrappedWeekId } from '../../domain/wrappedWeek'
import {
  SCHEMA_VERSION,
  type RunningTimer,
  type TimeEntry,
  type Workspace,
} from '../../domain/types'
import { createMemoryAdapter, MemoryFileStore, StorageError } from '../../storage'

const workspace: Workspace = {
  projects: [
    { id: 'numerical', name: 'Numerical Methods', color: '#818cf8', archived: false },
    { id: 'thermo', name: 'Thermodynamics', color: '#2dd4bf', archived: false },
    { id: 'dynamics', name: 'Dynamics', color: '#60a5fa', archived: false },
    { id: 'anatomy', name: 'Anatomy', color: '#fb7185', archived: false },
    { id: 'physiology', name: 'Physiology', color: '#c084fc', archived: false },
    { id: 'stats', name: 'Statistics', color: '#fbbf24', archived: false },
    { id: 'skills', name: 'Study Skills', color: '#4ade80', archived: false },
    { id: 'practice', name: 'Practice Week', color: '#94a3b8', archived: true },
  ],
  tags: [],
  study: {
    groups: [
      {
        id: 'engineering',
        name: 'Industrial Engineering',
        members: ['you', 'sam'],
        projectIds: ['numerical', 'thermo', 'dynamics', 'stats'],
      },
      {
        id: 'physio',
        name: 'Physiotherapy',
        members: ['kim', 'alex'],
        projectIds: ['anatomy', 'physiology', 'stats'],
      },
    ],
    sharedProjectIds: ['skills', 'practice'],
    direct: [],
  },
}

const engineering = [
  ['Newton’s method exercises', 'numerical'],
  ['Energy balance practice', 'thermo'],
  ['Free-body diagrams', 'dynamics'],
  ['Probability review', 'stats'],
  ['Past exam questions', 'thermo'],
  ['Plan next week', 'skills'],
] as const
const physiotherapy = [
  ['Shoulder anatomy flashcards', 'anatomy'],
  ['Respiration lecture review', 'physiology'],
  ['Confidence interval exercises', 'stats'],
  ['Lab prep', 'anatomy'],
  ['Nervous system notes', 'physiology'],
  ['Practice quiz', 'skills'],
] as const
const demoMembers = ['you', 'sam', 'kim', 'alex']

function sampleEntries(): TimeEntry[] {
  const entries: TimeEntry[] = []
  const now = new Date()
  const today = startOfDay(now)
  const slots = [8, 11, 14]
  for (let offset = 20; offset >= 0; offset--) {
    const day = addDays(today, -offset)
    for (const [memberIndex, login] of demoMembers.entries()) {
      const templates = memberIndex < 2 ? engineering : physiotherapy
      for (const [slot, hour] of slots.entries()) {
        const [description, projectId] =
          templates[(offset + memberIndex + slot * 2) % templates.length]!
        const minutes = 45 + ((offset + memberIndex + slot * 3) % 6) * 15
        const start = setMinutes(
          setHours(day, hour + ((offset + slot + memberIndex) % 2)),
          ((offset + slot * 2 + memberIndex) % 4) * 15,
        )
        const end = new Date(start.getTime() + minutes * 60_000)
        if (end > now) break
        entries.push({
          id: `demo-${offset}-${memberIndex}-${slot}`,
          login,
          start: start.toISOString(),
          end: end.toISOString(),
          description,
          projectId,
          tagIds: [],
          createdAt: start.toISOString(),
          updatedAt: start.toISOString(),
        })
      }
    }
  }
  return entries
}

function sampleTimers(): RunningTimer[] {
  return [
    {
      id: 'demo-timer-sam',
      login: 'sam',
      start: new Date(Date.now() - 42 * 60_000).toISOString(),
      description: 'Heat transfer problem set',
      projectId: 'thermo',
      tagIds: [],
    },
    {
      id: 'demo-timer-kim',
      login: 'kim',
      start: new Date(Date.now() - 23 * 60_000).toISOString(),
      description: 'Respiration practice questions',
      projectId: 'physiology',
      tagIds: [],
    },
  ]
}

/** localStorage key that makes demo writes fail (dev only), to exercise rollback paths. */
export const DEMO_FAIL_KEY = 'workaddict.demoFailWrites'

/** Demo store with GitHub-like write latency; in dev, writes can be forced to fail. */
class DemoFileStore extends MemoryFileStore {
  async write<T>(path: string, fn: (current: T | null) => T): Promise<T> {
    await new Promise((r) => setTimeout(r, 400))
    if (import.meta.env.DEV && localStorage.getItem(DEMO_FAIL_KEY) === '1') {
      throw new StorageError('offline')
    }
    return super.write(path, fn)
  }
}

export function createDemoAdapter() {
  const now = Date.now()
  const awardWeek = (offset: number) => wrappedWeekId(publishedStudyWeek(now, workspace.timeZone ?? 'UTC', offset))
  const files: Record<string, unknown> = {
    'tracker.json': { schemaVersion: SCHEMA_VERSION, createdAt: new Date().toISOString() },
    'workspace.json': workspace,
    'roles.json': { roles: { alex: 'leader' } },
    'wrapped/awards.json': {
      weeks: {
        [awardWeek(1)]: { sam: ['grinder', 'peakDay'], kim: ['earlyBird'], alex: ['specialist'] },
        [awardWeek(2)]: { sam: ['grinder'], you: ['focusser'] },
      },
      memberships: Object.fromEntries(demoMembers.map((login) => [login, [{ joinedAt: addDays(now, -30).toISOString() }]])),
    },
  }
  // The richer fixture is opt-in and only exists in the isolated review build.
  const review = import.meta.env.MODE === 'study-preview' &&
    new URLSearchParams(location.search).get('review') === '1'
  if (review) {
    const createdAt = addDays(now, -2).toISOString()
    const active: FeatureSuggestion[] = [
      {
        id: 'preview-quiet-hours',
        name: 'Quiet hours for messages',
        description: 'Let each person mute message notifications during their usual focus hours.',
        author: 'sam', createdAt, votes: { kim: 'support', alex: 'support', riley: 'neutral' },
      },
      {
        id: 'preview-weekly-target',
        name: 'Personal weekly study targets',
        description: 'Show progress against a personal study target without adding it to the team rankings.',
        author: 'kim', createdAt, votes: { sam: 'support', alex: 'neutral' },
      },
      {
        id: 'preview-calendar-jump',
        name: 'Jump to a session from Calendar',
        description: 'Make it easier to open the corresponding entry when reviewing a busy week.',
        author: 'alex', createdAt, votes: { you: 'neutral', riley: 'support' },
      },
    ]
    files['suggestions.json'] = { active }
    files['workspace.json'] = {
      ...workspace,
      projects: workspace.projects.map((project) => project.id === 'thermo'
        ? { ...project, name: 'Thermodynamics and Transport Phenomena' }
        : project),
    }
  }
  for (const e of sampleEntries()) {
    const path = `entries/${e.login}/${monthKey(e.start)}.json`
    ;((files[path] ??= []) as TimeEntry[]).push(e)
  }
  const timers = sampleTimers()
  if (review) timers[0]!.description = 'Heat transfer problem set — compare the transient and steady-state solutions before Friday’s lab'
  for (const t of timers) files[`timers/${t.login}.json`] = t
  return createMemoryAdapter(
    { login: 'you', avatarUrl: null },
    {
      store: new DemoFileStore(files),
      collaborators: [...demoMembers, 'riley'].map((login) => ({ login, avatarUrl: null })),
      admins: ['you'],
    },
  )
}
