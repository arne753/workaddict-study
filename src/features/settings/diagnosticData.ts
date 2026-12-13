import { StorageError } from '../../storage/errors'
import type { RepositoryMeasurement } from '../../storage/github/repositoryMetrics'
import type { Session } from '../auth/session'

const MAX_SAMPLES = 30
const SIZE_SAMPLE_PREFIX = 'workaddict.diagnostics-size.v1:'
export const STORAGE_ADVISORY_KB = 1_000_000
export const STALE_METADATA_MS = 15 * 60_000

interface SizeSample { day: string; sizeKb: number }

export function diagnosticStorageKey(session: Session, login: string) {
  const scope = session.mode === 'github' ? [session.repo.toLowerCase(), session.branch] : ['demo']
  return `${SIZE_SAMPLE_PREFIX}${JSON.stringify([...scope, login.toLowerCase()])}`
}

export function clearSizeSamples() {
  try {
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index)
      if (key?.startsWith(SIZE_SAMPLE_PREFIX)) localStorage.removeItem(key)
    }
  } catch { return }
}

export function readSizeSamples(key: string): SizeSample[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter((record): record is SizeSample => record !== null && typeof record === 'object' &&
      typeof record.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(record.day) &&
      typeof record.sizeKb === 'number' && Number.isSafeInteger(record.sizeKb) && record.sizeKb >= 0)
      .map(({ day, sizeKb }) => ({ day, sizeKb })).sort((first, second) => first.day.localeCompare(second.day)).slice(-MAX_SAMPLES)
  } catch { return [] }
}

export function recordSizeSample(key: string, value: RepositoryMeasurement | null) {
  const samples = readSizeSamples(key)
  if (!value || value.sizeKb === null || !Number.isFinite(value.observedAt)) return samples
  const day = new Date(value.observedAt).toISOString().slice(0, 10)
  const next = [...samples.filter((sample) => sample.day !== day), { day, sizeKb: value.sizeKb }]
    .sort((first, second) => first.day.localeCompare(second.day)).slice(-MAX_SAMPLES)
  try { localStorage.setItem(key, JSON.stringify(next)) } catch { return samples }
  return next
}

export function displaySize(sizeKb: number, lang: string) {
  const shown = Math.abs(sizeKb)
  const divisor = shown >= 1_000_000 ? 1_000_000 : shown >= 1000 ? 1000 : 1
  const unit = divisor === 1_000_000 ? 'GB' : divisor === 1000 ? 'MB' : 'KB'
  return `${new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(sizeKb / divisor)} ${unit}`
}

export function queryFailure(error: unknown) {
  if (!(error instanceof StorageError)) return 'unknown'
  if (error.kind === 'offline') return 'offline'
  if (error.kind === 'timeout') return 'timeout'
  if (error.kind === 'rateLimit') return 'limited'
  if (error.kind === 'forbidden' || error.kind === 'auth' || error.kind === 'notFound' || error.kind === 'publicRepo') return 'access'
  return 'unknown'
}
