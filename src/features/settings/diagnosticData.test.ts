import { beforeEach, describe, expect, it } from 'vitest'
import type { Session } from '../auth/session'
import { StorageError } from '../../storage/errors'
import { repositoryMeasurement } from '../../storage/github/repositoryMetrics'
import { createGitHubAdapter, getCachedWorkspaceMeasurement, refreshRepositoryMeasurements } from '../../storage/github/githubAdapter'
import { FakeGitHub } from '../../storage/github/fakeGitHub'
import { diagnosticStorageKey, displaySize, queryFailure, readSizeSamples, recordSizeSample } from './diagnosticData'

const session: Session = { mode: 'github', repo: 'Synthetic/Study', branch: 'main', token: 'test-secret' }

describe('repository diagnostics', () => {
  beforeEach(() => localStorage.clear())

  it('uses numeric GitHub sizes, aliases visibility and displays KB, MB or GB with locale', () => {
    expect(repositoryMeasurement({ size: 1350000, private: true }, 12)).toEqual({ observedAt: 12, sizeKb: 1350000, visibility: 'private' })
    expect(repositoryMeasurement({ size: '123', visibility: 'internal' }, 12)).toMatchObject({ sizeKb: null, visibility: 'internal' })
    expect(repositoryMeasurement({ size: -123 }, 12)).toMatchObject({ sizeKb: null, visibility: 'unknown' })
    expect(displaySize(0, 'en')).toBe('0 KB')
    expect(displaySize(1500, 'de')).toBe('1,5 MB')
    expect(displaySize(1_500_000, 'en')).toBe('1.5 GB')
  })

  it('keeps bounded daily measurements with no data, identifiers or credentials in the sampled payload', () => {
    const key = diagnosticStorageKey(session, 'student')
    expect(key).not.toContain('test-secret')
    recordSizeSample(key, null)
    expect(readSizeSamples(key)).toEqual([])
    for (let day = 1; day <= 33; day += 1) recordSizeSample(key,
      { observedAt: Date.UTC(2026, 8, day), sizeKb: day, visibility: 'private' })
    const samples = recordSizeSample(key, { observedAt: Date.UTC(2026, 9, 3, 10), sizeKb: 50, visibility: 'private' })
    expect(samples).toHaveLength(30)
    expect(samples.at(-1)).toEqual({ day: '2026-10-03', sizeKb: 50 })
    expect(readSizeSamples(diagnosticStorageKey(session, 'other'))).toEqual([])
    expect(readSizeSamples(diagnosticStorageKey({ ...session, branch: 'other' }, 'student'))).toEqual([])
    expect(localStorage.getItem(key)).not.toMatch(/secret|visibility|student|description/)
  })

  it('reports allowlisted failure classes instead of arbitrary error messages or paths', () => {
    expect(queryFailure(new StorageError('timeout', 'a private description'))).toBe('timeout')
    expect(queryFailure(new StorageError('forbidden', 'a private URL'))).toBe('access')
    expect(queryFailure(new Error('authorization header'))).toBe('unknown')
  })

  it('rechecks real GitHub repository admin permission before refreshing source metadata', async () => {
    const api = new FakeGitHub('synthetic', 'study')
    api.users['test-secret'] = 'student'
    api.admins.add('student')
    api.repoSizeKb = 250
    const adapter = createGitHubAdapter({ token: 'test-secret', owner: 'synthetic', repo: 'study', branch: 'main', fetchFn: api.fetch })
    const current = await refreshRepositoryMeasurements(adapter)
    expect(current).toMatchObject({ workspace: { sizeKb: 250, visibility: 'private' }, source: null })
    expect(getCachedWorkspaceMeasurement(adapter)).toMatchObject({ sizeKb: 250 })
    const sourcePath = 'GET /repos/arne753/workaddict-study'
    expect(api.count(sourcePath)).toBe(1)
    api.admins.delete('student')
    await expect(refreshRepositoryMeasurements(adapter)).rejects.toMatchObject({ kind: 'forbidden' })
    expect(api.count(sourcePath)).toBe(1)
  })
})
