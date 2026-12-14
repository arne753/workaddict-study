import { waitFor } from '@testing-library/react'
import { createStore, entries, set, setMany } from 'idb-keyval'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeDevice } from './testVault'
import { gitBlobSha } from '../../storage/github/githubStore'
import { createPrivateStudyCache, purgePrivateStudyCache, type StudyCacheAccess } from './privateStudyCache'
import { MAX_BLOB_AGE_MS, MAX_CACHE_BLOBS, PRIVATE_CACHE_DB, privateStudyDisk, type EncryptedStudyRecord } from './privateStudyCacheDb'

const store = () => createStore(PRIVATE_CACHE_DB, 'ciphertext')
const stored = () => entries<string, EncryptedStudyRecord>(store())
const identity = ['synthetic-student', 'synthetic/study', 'main'] as const
const study = '[{"description":"synthetic private study description"}]'

async function setup() {
  const vault = fakeDevice().tab()
  await vault.create()
  let allowed = true
  const session: StudyCacheAccess = { identity, allowed: () => allowed,
    seal: (scope, value) => vault.sealStudyCache(scope, value), open: (scope, value) => vault.openStudyCache(scope, value) }
  return { session, stop: () => { allowed = false }, sha: await gitBlobSha(study), vault }
}

describe('authenticated encrypted blob reuse', () => {
  beforeEach(async () => { await purgePrivateStudyCache() })

  it('stores ciphertext only after activation and reuses only the current authenticated scope', async () => {
    const { session, sha } = await setup()
    const anonymous = createPrivateStudyCache()
    await anonymous.set(sha, study, true)
    expect(await stored()).toEqual([])
    const writer = createPrivateStudyCache()
    await writer.activate(session)
    await writer.set(sha, study, true)
    await waitFor(async () => expect(await stored()).toHaveLength(1))
    const record = (await stored())[0]!
    expect(record[0]).not.toContain('synthetic')
    expect(new TextDecoder().decode(record[1].data)).not.toContain('private study description')
    const returning = createPrivateStudyCache()
    expect(await returning.get(sha, true)).toBeUndefined()
    await returning.activate(session)
    expect(await returning.get(sha, false)).toBeUndefined()
    expect(await returning.get(sha, true)).toBe(study)
    expect(returning.diagnostics?.()).toMatchObject({ mode: 'encrypted', diskHits: 1 })
    for (const other of [['another', 'synthetic/study', 'main'], ['synthetic-student', 'synthetic/other', 'main'],
      ['synthetic-student', 'synthetic/study', 'different']] as const) {
      const cache = createPrivateStudyCache()
      await cache.activate({ ...session, identity: other })
      expect(await cache.get(sha, true)).toBeUndefined()
    }
  })

  it('rejects altered, misplaced, expired and version-incompatible ciphertext and stale authorizations', async () => {
    const { session, sha, stop } = await setup()
    const writer = createPrivateStudyCache()
    await writer.activate(session)
    await writer.set(sha, study, true)
    await waitFor(async () => expect(await stored()).toHaveLength(1))
    const [context, sealed] = (await stored())[0]!
    const otherSha = await gitBlobSha('[]')
    await set(context.replace(sha, otherSha), sealed, store())
    const reader = createPrivateStudyCache()
    await reader.activate(session)
    expect(await reader.get(otherSha, true)).toBeUndefined()
    for (const bad of [{ ...sealed, version: 2 }, { ...sealed, savedAt: Date.now() - MAX_BLOB_AGE_MS - 4000 },
      { ...sealed, data: new ArrayBuffer(sealed.data.byteLength) }]) {
      await set(context, bad, store())
      expect(await reader.get(sha, true)).toBeUndefined()
    }
    await set(context, sealed, store())
    stop()
    expect(await reader.get(sha, true)).toBeUndefined()
    expect(reader.diagnostics?.().mode).toBe('memory')
  })

  it('encrypts previously memory-only history once after the saved profile is authorized', async () => {
    const { session, sha } = await setup()
    const seal = vi.fn(session.seal)
    const cache = createPrivateStudyCache()
    const timer = '{"timer":"synthetic active timer"}'
    const timerSha = await gitBlobSha(timer)
    await cache.set(sha, study, true)
    await cache.set(timerSha, timer, false)
    expect(await cache.get(sha, false)).toBe(study)
    expect(await cache.get(timerSha, true)).toBe(timer)
    expect(seal).not.toHaveBeenCalled()
    expect(await stored()).toEqual([])

    await cache.activate({ ...session, seal })
    await waitFor(async () => expect(await stored()).toHaveLength(1))
    expect(seal).toHaveBeenCalledTimes(1)
    const returning = createPrivateStudyCache()
    await returning.activate(session)
    expect(await returning.get(sha, true)).toBe(study)
    expect(await returning.get(timerSha, true)).toBeUndefined()
  })

  it('does not promote memory-only history after authorization is lost', async () => {
    const { session, sha, stop } = await setup()
    const seal = vi.fn(session.seal)
    const cache = createPrivateStudyCache()
    await cache.set(sha, study, true)
    stop()
    await cache.activate({ ...session, seal })
    expect(await cache.get(sha, true)).toBe(study)
    expect(seal).not.toHaveBeenCalled()
    expect(await stored()).toEqual([])
  })

  it('never persists writes with the wrong content hash, and purges the previous generation across tabs', async () => {
    const { session, sha } = await setup()
    const writer = createPrivateStudyCache()
    const otherTab = createPrivateStudyCache()
    await Promise.all([writer.activate(session), otherTab.activate(session)])
    await writer.set(sha, study, true)
    await waitFor(async () => expect(await stored()).toHaveLength(1))
    const [context, ciphertext] = (await stored())[0]!
    await purgePrivateStudyCache()
    expect(await otherTab.get(sha, true)).toBeUndefined()
    await set(context, ciphertext, store())
    const restarted = createPrivateStudyCache()
    await restarted.activate(session)
    expect(await restarted.get(sha, true)).toBeUndefined()
    await restarted.set(sha, 'not the original blob', true)
    expect(await restarted.get(sha, true)).toBe('not the original blob')
    await waitFor(async () => expect((await stored()).map(([key]) => key)).toEqual([context]))
  })

  it('falls back to memory when storage is denied or quota is exceeded', async () => {
    const { session, sha } = await setup()
    const reader = createPrivateStudyCache()
    const denied = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage disabled') })
    try { await reader.activate(session); expect(reader.diagnostics?.().mode).toBe('memory') }
    finally { denied.mockRestore() }
    await reader.activate(session)
    const write = vi.spyOn(privateStudyDisk, 'store').mockRejectedValue(new DOMException('Storage exhausted', 'QuotaExceededError'))
    try {
      await reader.set(sha, study, true)
      await waitFor(() => expect(reader.diagnostics?.().mode).toBe('memory'))
      expect(await reader.get(sha, true)).toBe(study)
    } finally { write.mockRestore() }
  })

  it('cannot decrypt cached history after a vault lock or key rotation', async () => {
    const { session, sha, vault } = await setup()
    await vault.setPassword('synthetic test passphrase')
    const access = { ...session, allowed: () => vault.getSnapshot().status === 'unlocked' }
    const writer = createPrivateStudyCache()
    await writer.activate(access)
    await writer.set(sha, study, true)
    await waitFor(async () => expect(await stored()).toHaveLength(1))
    await vault.lock()
    const reader = createPrivateStudyCache()
    await reader.activate(access)
    expect(await reader.get(sha, true)).toBeUndefined()
    expect(await vault.unlock('synthetic test passphrase')).toBe(true)
    expect(await vault.changePassword('synthetic test passphrase', 'another synthetic passphrase')).toBe(true)
    await reader.activate(access)
    expect(await reader.get(sha, true)).toBeUndefined()
  })

  it('evicts the oldest ciphertext when the disk budget is exceeded', async () => {
    const now = Date.now()
    const records = new Map(Array.from({ length: MAX_CACHE_BLOBS + 3 }, (_, index) => [`test${index}`, {
      version: 1 as const, savedAt: now - (MAX_CACHE_BLOBS + 3 - index), iv: new Uint8Array(12), data: new ArrayBuffer(16),
    }]))
    await privateStudyDisk.store(records, now)
    const saved = await stored()
    expect(saved).toHaveLength(MAX_CACHE_BLOBS)
    expect(saved.some(([key]) => key === 'test0')).toBe(false)
  })

  it('discards the disposable database contents when unindexed records prevent bounded eviction', async () => {
    await setMany(Array.from({ length: MAX_CACHE_BLOBS + 1 }, (_unused, index) => [`malformed-${index}`, {}]), store())
    const now = Date.now()
    await privateStudyDisk.store(new Map([['valid', { version: 1, savedAt: now, iv: new Uint8Array(12), data: new ArrayBuffer(16) }]]), now)
    expect(await stored()).toEqual([])
  })

  it('reads only requested records when a malformed scope exceeds the bulk-read bound', async () => {
    const record = { version: 1, savedAt: Date.now(), iv: new Uint8Array(12), data: new ArrayBuffer(16) }
    const malformed = Array.from({ length: MAX_CACHE_BLOBS + 1 }, (_unused, index): [string, object] => [`scope:unrequested-${index}`, {}])
    await setMany([['scope:requested', record], ...malformed], store())
    const bulk = vi.spyOn(IDBObjectStore.prototype, 'getAll')
    try {
      const results = await Promise.all(['scope:requested', ...Array.from({ length: 31 }, (_unused, index) => `scope:missing-${index}`)]
        .map((key) => privateStudyDisk.read(key)))
      expect(results.filter(Boolean)).toHaveLength(1)
      expect(results[0]).toMatchObject({ version: 1, savedAt: record.savedAt })
      expect((results[0] as EncryptedStudyRecord).data.byteLength).toBe(16)
      expect(bulk).not.toHaveBeenCalled()
    } finally { bulk.mockRestore() }
  })
})
