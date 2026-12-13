export interface RepositoryMeasurement {
  readonly observedAt: number
  readonly sizeKb: number | null
  readonly visibility: 'private' | 'public' | 'internal' | 'unknown'
}

export function repositoryMeasurement(value: { size?: unknown; visibility?: unknown; private?: unknown }, observedAt: number): RepositoryMeasurement {
  const sizeKb = typeof value.size === 'number' && Number.isSafeInteger(value.size) && value.size >= 0 ? value.size : null
  const visibility = value.visibility === 'public' || value.visibility === 'private' || value.visibility === 'internal' ? value.visibility
    : value.private === true ? 'private' : value.private === false ? 'public' : 'unknown'
  return { sizeKb, visibility, observedAt }
}
