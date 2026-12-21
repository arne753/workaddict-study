import { isWrappedWeekId, legacyWrappedWeekId, usesCompletedWrappedSessions, type WrappedOpeningProof, type WrappedViews } from '../../domain/wrappedWeek'
import { WRAPPED_AWARDS, type WrappedAwardId } from '../../domain/wrappedAwardIds'
import { decodeWrappedViews } from '../../storage/validate'
import type { Session } from '../auth/session'

const MAX_SEEN = 16

export function wrappedSeenKey(session: Session, login: string) {
  const workspace = session.mode === 'github' ? ['github', session.repo.toLowerCase(), session.branch] : ['demo']
  return `workaddict.wrapped-seen.v1:${JSON.stringify([...workspace, login.toLowerCase()])}`
}

export function wrappedPendingKey(seenKey: string) {
  return seenKey.replace('wrapped-seen.v1:', 'wrapped-pending.v1:')
}

export function wrappedVerifiedKey(seenKey: string) {
  return seenKey.replace('wrapped-seen.v1:', 'wrapped-completed.v1:')
}

export function wrappedLocalValue(key: string) {
  try { return localStorage.getItem(key) } catch { return null }
}

function parseSeen(raw: string | null) {
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(key)).slice(0, MAX_SEEN) : []
  } catch { return [] }
}

export function hasSeenWrapped(key: string, week: string) {
  return parseSeen(wrappedLocalValue(key)).includes(week)
}

export function noteSeenWrapped(key: string, week: string) {
  try {
    const seen = parseSeen(localStorage.getItem(key)).filter((item) => item !== week)
    localStorage.setItem(key, JSON.stringify([week, ...seen].slice(0, MAX_SEEN)))
  } catch { return }
}

export function localWrappedViews(seen: string | null, pending: string | null): WrappedViews {
  const views: Record<string, string | null> = {}
  for (const date of parseSeen(seen)) {
    const id = legacyWrappedWeekId(date)
    if (id) views[id] = null
  }
  return { ...views, ...pendingWrappedViews(pending) }
}

function pendingWrappedViews(raw: string | null): WrappedViews {
  try { return decodeWrappedViews(JSON.parse(raw ?? '{}')) ?? {} } catch { return {} }
}

export interface PendingWrappedOpening {
  at: string
  proof: WrappedOpeningProof
}

export function pendingVerifiedOpenings(raw: string | null): Record<string, PendingWrappedOpening> {
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}')
    if (!parsed || typeof parsed !== 'object') return {}
    return Object.fromEntries(Object.entries(parsed).flatMap(([id, value]) => {
      const { at, proof } = (value ?? {}) as Partial<PendingWrappedOpening>
      if (!isWrappedWeekId(id) || !usesCompletedWrappedSessions(id) ||
          !at || !decodeWrappedViews({ [id]: at }) || !proof ||
          !Number.isFinite(proof.start) || !Number.isFinite(proof.end) || proof.start >= proof.end ||
          !Array.isArray(proof.awardIds) || !proof.awardIds.every((award: WrappedAwardId) => WRAPPED_AWARDS.includes(award))) return []
      return [[id, { at, proof }]]
    }))
  } catch { return {} }
}

export function saveVerifiedOpening(key: string, id: string, opening: PendingWrappedOpening) {
  try {
    const pending = pendingVerifiedOpenings(localStorage.getItem(key))
    localStorage.setItem(key, JSON.stringify({ ...pending, [id]: opening }))
  } catch { return }
}

export function clearSyncedVerifiedOpenings(key: string, recorded: WrappedViews) {
  try {
    const pending = Object.entries(pendingVerifiedOpenings(localStorage.getItem(key)))
    const remaining = pending.filter(([id]) => !Object.hasOwn(recorded, id))
    if (remaining.length === pending.length) return
    if (remaining.length) localStorage.setItem(key, JSON.stringify(Object.fromEntries(remaining)))
    else localStorage.removeItem(key)
  } catch { return }
}

export function queueWrappedView(key: string, id: string, at: string) {
  try {
    const pending = pendingWrappedViews(localStorage.getItem(key))
    if (Object.hasOwn(pending, id)) return
    localStorage.setItem(key, JSON.stringify({ ...pending, [id]: at }))
  } catch { return }
}

export function clearSyncedWrappedViews(key: string, recorded: WrappedViews) {
  try {
    const pending = Object.entries(pendingWrappedViews(localStorage.getItem(key)))
    const remaining = pending.filter(([id]) => !Object.hasOwn(recorded, id))
    if (remaining.length === pending.length) return
    if (remaining.length) localStorage.setItem(key, JSON.stringify(Object.fromEntries(remaining)))
    else localStorage.removeItem(key)
  } catch { return }
}
