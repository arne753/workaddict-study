import type { Session } from '../auth/session'

const MAX_SEEN = 16

export function wrappedSeenKey(session: Session, login: string) {
  const workspace = session.mode === 'github' ? ['github', session.repo.toLowerCase(), session.branch] : ['demo']
  return `workaddict.wrapped-seen.v1:${JSON.stringify([...workspace, login.toLowerCase()])}`
}

function parseSeen(raw: string | null) {
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(key)).slice(0, MAX_SEEN) : []
  } catch { return [] }
}

export function hasSeenWrapped(key: string, week: string) {
  try { return parseSeen(localStorage.getItem(key)).includes(week) } catch { return false }
}

export function noteSeenWrapped(key: string, week: string) {
  try {
    const seen = parseSeen(localStorage.getItem(key)).filter((item) => item !== week)
    localStorage.setItem(key, JSON.stringify([week, ...seen].slice(0, MAX_SEEN)))
  } catch { return }
}
