import { useSyncExternalStore } from 'react'
import {
  emptyVault,
  isPasswordKdf,
  openVault,
  parseVault,
  protectionOf,
  sealExport,
  sealVault,
  type VaultBlob,
  type VaultData,
  type VaultKdf,
  type VaultProtection,
} from './vault'
import { deriveKey, makeCheck, newDeviceKey, newKdf, openStudyBlob, sealStudyBlob, type StudyCiphertext } from './vaultCrypto'
import { browserEnv, KEY_WAIT_MS, VAULT_KEY, type VaultEnv, type VaultMessage } from './vaultSync'

/**
 * The workspace vault of this browser: create, unlock, lock, read-modify-write under a cross-tab
 * lock, set/change/remove the password, export, reset. One instance per tab.
 *
 * Two protections: a random device key kept in IndexedDB (the default, no prompt) or an optional
 * password. Tabs of a password vault share the unlocked key over the channel; tabs of a device
 * vault each load the key from IndexedDB.
 */

/** Unlock mode of v1 vaults ("stay" or absent); read and removed by the migration only. */
export const LEGACY_MODE_KEY = 'workaddict.vaultUnlock'
/**
 * The one-time "Keep password / Remove password" question for vaults that used "Ask on every
 * visit" before: `pending` until answered, then `done`.
 */
export const PASSWORD_ASKED_KEY = 'workaddict.passwordAsked'

/** `unreadable`: a device vault whose key is missing or does not fit (IndexedDB was cleared). */
export type VaultStatus = 'none' | 'locked' | 'unlocked' | 'unreadable'

export interface VaultSnapshot {
  /** False until startup found out whether the vault can be unlocked without a prompt. */
  ready: boolean
  status: VaultStatus
  /** Decrypted contents while unlocked. */
  data: VaultData | null
  /** How the vault is protected; `device` when there is no vault. */
  protection: VaultProtection
  /** This tab unlocked a migrated "Ask on every visit" vault: ask once to keep or remove the password. */
  askKeepPassword: boolean
}

/** What happened, for listeners that react to more than the snapshot (other tabs locking etc.). */
export type VaultEvent = 'unlocked' | 'locked' | 'changed' | 'forgotten'

export class VaultLockedError extends Error {
  constructor() {
    super('The workspace vault is locked')
  }
}

export interface VaultStore {
  getSnapshot(): VaultSnapshot
  subscribe(fn: () => void): () => void
  onEvent(fn: (e: VaultEvent) => void): () => void
  sealStudyCache(context: string, value: string): Promise<StudyCiphertext | undefined>
  openStudyCache(context: string, ciphertext: StudyCiphertext): Promise<string | undefined>
  /** Startup: migrate v1 vaults, unlock from IndexedDB or from another tab when possible. Idempotent. */
  init(): Promise<void>
  /**
   * A new vault under a new device key, replacing any existing one. Throws when the browser cannot
   * store the key; then nothing is written.
   */
  create(data?: VaultData): Promise<void>
  /** False for a wrong password; the vault stays locked and unchanged. */
  unlock(password: string): Promise<boolean>
  /** Password vaults only: forgets the key in every tab. */
  lock(): Promise<void>
  update(fn: (data: VaultData) => VaultData): Promise<VaultData>
  /** True when `password` opens a password vault. */
  verify(password: string): Promise<boolean>
  /** Device → password. Deletes the stored device key. */
  setPassword(password: string): Promise<void>
  /** False for a wrong current password. */
  changePassword(current: string, next: string): Promise<boolean>
  /** Password → device. False for a wrong current password. */
  removePassword(current: string): Promise<boolean>
  /** Answers the one-time question after a migrated "Ask on every visit" vault was unlocked. */
  answerPasswordQuestion(choice: 'keep' | 'remove'): Promise<void>
  /** Removes the vault and the stored key; other tabs sign out ("Forget all", "Reset"). */
  forget(): Promise<void>
  /** The workspaces sealed under a file password, in the v1 export shape. */
  exportFile(password: string): Promise<VaultBlob>
  /** Makes imported workspaces this device's vault under a new device key, replacing any existing one. */
  adopt(data: VaultData): Promise<void>
  /** Stops listening to other tabs (tests). */
  dispose(): void
}

export function createVaultStore(env: VaultEnv, opts: { iterations?: number } = {}): VaultStore {
  let key: CryptoKey | null = null
  /** The password just typed to unlock a migrated vault; kept only for the one-time question. */
  let questionPassword: string | null = null
  let snapshot: VaultSnapshot = {
    ready: false,
    status: 'none',
    data: null,
    protection: 'device',
    askKeepPassword: false,
  }
  const listeners = new Set<() => void>()
  const eventListeners = new Set<(e: VaultEvent) => void>()
  let initPromise: Promise<void> | null = null
  let keyArrived: (() => void) | null = null
  let keyRevision = 0
  let acceptsPasswordBroadcasts = true
  let writeQueue: Promise<unknown> = Promise.resolve()
  let pendingForget: Promise<void> | null = null

  const withVaultWrite = <Value,>(task: () => Promise<Value>): Promise<Value> => {
    const pending = writeQueue.then(() => env.withLock(task))
    writeQueue = pending.catch(() => {})
    return pending
  }

  const setSnapshot = (patch: Partial<VaultSnapshot>) => {
    snapshot = { ...snapshot, ...patch }
    listeners.forEach((l) => l())
  }
  const emit = (e: VaultEvent) => eventListeners.forEach((l) => l(e))
  const post = (msg: VaultMessage) => env.channel?.post(msg)

  const readBlob = (raw = pendingForget ? null : env.storage.get(VAULT_KEY)): VaultBlob | null => {
    if (!raw) return null
    const parsed = parseVault(raw)
    return parsed.ok ? parsed.blob : null
  }
  const observeVault = () => {
    const revision = keyRevision
    const raw = pendingForget ? null : env.storage.get(VAULT_KEY)
    return { blob: readBlob(raw), revision, current: () => !pendingForget && revision === keyRevision && raw === env.storage.get(VAULT_KEY) }
  }
  const writeBlob = (blob: VaultBlob) => {
    const raw = JSON.stringify(blob)
    env.storage.set(VAULT_KEY, raw)
    if (env.storage.get(VAULT_KEY) !== raw) throw new Error('The saved workspace vault could not be written to browser storage')
  }
  const protectionNow = (): VaultProtection => {
    const blob = readBlob()
    return blob ? protectionOf(blob.kdf) : 'device'
  }

  /** Status without a key. */
  const keylessStatus = (): VaultStatus => {
    const blob = readBlob()
    if (!blob) return 'none'
    return protectionOf(blob.kdf) === 'device' ? 'unreadable' : 'locked'
  }

  const clearQuestion = () => {
    questionPassword = null
    if (snapshot.askKeepPassword) setSnapshot({ askKeepPassword: false })
  }

  const dropKey = () => {
    key = null
    questionPassword = null
    setSnapshot({
      status: keylessStatus(),
      data: null,
      protection: protectionNow(),
      askKeepPassword: false,
    })
  }

  const invalidateKeyOperations = () => {
    keyRevision += 1
    acceptsPasswordBroadcasts = false
    keyArrived?.()
  }

  const applyLock = () => {
    invalidateKeyOperations()
    dropKey()
    emit('locked')
  }

  const applyForget = () => {
    invalidateKeyOperations()
    key = null
    questionPassword = null
    setSnapshot({ status: 'none', data: null, protection: 'device', askKeepPassword: false })
    emit('forgotten')
  }

  /** Takes a key (from IndexedDB, another tab or a password) if it opens the current vault. */
  const adoptKey = async (candidate: CryptoKey, revision = keyRevision): Promise<boolean> => {
    for (let attempt = 0; attempt < 2 && revision === keyRevision; attempt += 1) {
      const observed = observeVault()
      const blob = observed.blob
      if (!blob || (protectionOf(blob.kdf) === 'password' && !acceptsPasswordBroadcasts)) return false
      const data = await openVault(candidate, blob)
      if (!observed.current()) continue
      if (!data) return false
      const wasUnlocked = snapshot.status === 'unlocked'
      key = candidate
      setSnapshot({ status: 'unlocked', data, protection: protectionOf(blob.kdf) })
      emit(wasUnlocked ? 'changed' : 'unlocked')
      keyArrived?.()
      return true
    }
    return false
  }

  /** Asks an unlocked tab for the key of a password vault. */
  const requestKey = async () => {
    if (!env.channel || key || !acceptsPasswordBroadcasts) return
    let finish!: () => void
    const arrived = new Promise<void>((resolve) => { finish = resolve })
    keyArrived = finish
    post({ type: 'key-request' })
    await Promise.race([arrived, env.wait(KEY_WAIT_MS)])
    if (keyArrived === finish) keyArrived = null
  }

  /** Finds a key for the vault as it is now: the stored device key or one from another tab. */
  const recoverKey = async (blob: VaultBlob): Promise<boolean> => {
    const revision = keyRevision
    if (protectionOf(blob.kdf) === 'device') {
      const stored = await env.keys.get()
      return !!stored && (await adoptKey(stored, revision))
    }
    await requestKey()
    return !!key
  }

  /** Re-reads the vault after another tab wrote it. */
  const refresh = async () => {
    const observed = observeVault()
    const blob = observed.blob
    if (!blob) {
      if (key || keyArrived || snapshot.status !== 'none') applyForget()
      return
    }
    const startingKey = key
    const data = startingKey ? await openVault(startingKey, blob) : null
    if (!observed.current() || startingKey !== key) return
    if (data) {
      setSnapshot({ data, protection: protectionOf(blob.kdf) })
      emit('changed')
      return
    }
    // Re-encrypted under a key this tab does not have yet (new device key or new password).
    // A locked tab of a password vault waits for the key message instead of asking on every write.
    const hadKey = !!key
    key = null
    if ((hadKey || protectionOf(blob.kdf) === 'device') && (await recoverKey(blob))) return
    if (!observed.current() || key) return
    dropKey()
    if (hadKey) emit('locked')
  }

  /** Seals `data` under `newKey`/`kdf` as the next revision of the vault. */
  const reseal = async (
    newKey: CryptoKey,
    kdf: VaultKdf,
    data: VaultData,
    observed: ReturnType<typeof observeVault>,
  ) => {
    const blob = await sealVault(newKey, kdf, data, (observed.blob?.rev ?? 0) + 1, await makeCheck(newKey))
    if (!observed.current()) throw new VaultLockedError()
    const written = JSON.stringify(blob)
    env.storage.set(VAULT_KEY, written)
    return () => observed.revision === keyRevision && written === env.storage.get(VAULT_KEY)
  }

  /** Puts a new device key in place of whatever the vault had. */
  const writeDeviceVault = async (data: VaultData, observed: ReturnType<typeof observeVault>) => {
    const newKey = await newDeviceKey()
    if (!observed.current()) throw new VaultLockedError()
    await env.keys.set(newKey)
    const current = await reseal(newKey, { name: 'device' }, data, observed)
    return { newKey, current }
  }

  const sealUnderDeviceKey = async (data: VaultData, observed = observeVault()): Promise<CryptoKey> => {
    const result = await withVaultWrite(() => writeDeviceVault(data, observed))
    if (!result.current()) throw new VaultLockedError()
    return result.newKey
  }

  const becomeUnlocked = (newKey: CryptoKey, data: VaultData, event: VaultEvent) => {
    acceptsPasswordBroadcasts = true
    key = newKey
    setSnapshot({
      ready: true,
      status: 'unlocked',
      data,
      protection: protectionNow(),
      askKeepPassword: questionPassword !== null,
    })
    emit(event)
  }

  /** Opens the vault with `password`; null for a wrong password or a device vault. */
  const openWithPassword = async (password: string, blob: VaultBlob | null) => {
    if (!blob || !isPasswordKdf(blob.kdf)) return null
    const candidate = await deriveKey(password, blob.kdf)
    const data = await openVault(candidate, blob)
    return data ? { key: candidate, data } : null
  }

  /**
   * v1 vaults (design D5): "stay" with a working stored key moves to a device key; "ask", or
   * "stay" without a usable key, keeps the passphrase as the password and asks once later.
   */
  const migrateV1 = async (observed: ReturnType<typeof observeVault>, blob: VaultBlob): Promise<void> => {
    const stay = env.storage.get(LEGACY_MODE_KEY) === 'stay'
    if (stay) {
      const stored = await env.keys.get()
      const data = stored ? await openVault(stored, blob) : null
      if (!observed.current()) return
      if (stored && data) {
        try {
          const newKey = await sealUnderDeviceKey(data, observed)
          env.storage.remove(LEGACY_MODE_KEY)
          key = newKey
          setSnapshot({ status: 'unlocked', data, protection: 'device' })
          emit('unlocked')
          return
        } catch {
          // IndexedDB refuses the new key: keep the old vault and its key, try again next start.
          await adoptKey(stored, observed.revision)
          return
        }
      }
    }
    env.storage.remove(LEGACY_MODE_KEY)
    await env.keys.remove()
    if (env.storage.get(PASSWORD_ASKED_KEY) !== 'done')
      env.storage.set(PASSWORD_ASKED_KEY, 'pending')
  }

  const onMessage = (msg: VaultMessage) => {
    switch (msg.type) {
      case 'key-request':
        if (key && snapshot.protection === 'password') post({ type: 'key', key })
        break
      case 'key':
        if (msg.key !== key) void adoptKey(msg.key)
        break
      case 'locked':
        if (protectionNow() === 'password') applyLock()
        break
      case 'changed':
        void refresh()
        break
      case 'forget':
        applyForget()
        break
    }
  }
  const unsubscribe = [
    env.channel?.subscribe(onMessage),
    env.onStorage(VAULT_KEY, () => void refresh()),
  ]

  const store: VaultStore = {
    getSnapshot: () => snapshot,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    onEvent(fn) {
      eventListeners.add(fn)
      return () => eventListeners.delete(fn)
    },
    async sealStudyCache(context, value) {
      const current = key
      if (!current) return undefined
      const revision = keyRevision
      const result = await sealStudyBlob(current, context, value)
      return current === key && revision === keyRevision ? result : undefined
    },
    async openStudyCache(context, ciphertext) {
      const current = key
      if (!current) return undefined
      const revision = keyRevision
      const result = await openStudyBlob(current, context, ciphertext)
      return current === key && revision === keyRevision ? result : undefined
    },

    init() {
      initPromise ??= (async () => {
        // Created or unlocked before startup finished.
        if (key) return setSnapshot({ ready: true })
        const observed = observeVault()
        const blob = observed.blob
        if (!blob) {
          setSnapshot({ ready: true, status: 'none', protection: 'device' })
          return
        }
        setSnapshot({ status: 'locked', protection: protectionOf(blob.kdf) })
        if (blob.v < 2) await migrateV1(observed, blob)
        if (!key && observed.revision === keyRevision) {
          const current = readBlob()
          if (current) await recoverKey(current)
        }
        if (!key) dropKey()
        setSnapshot({ ready: true })
      })()
      return initPromise
    },

    async create(data = emptyVault()) {
      const newKey = await sealUnderDeviceKey(data)
      env.storage.remove(LEGACY_MODE_KEY)
      env.storage.remove(PASSWORD_ASKED_KEY)
      questionPassword = null
      becomeUnlocked(newKey, data, 'unlocked')
    },

    async unlock(password) {
      const observed = observeVault()
      const opened = await openWithPassword(password, observed.blob)
      if (!opened || !observed.current()) return false
      if (env.storage.get(PASSWORD_ASKED_KEY) === 'pending') questionPassword = password
      becomeUnlocked(opened.key, opened.data, 'unlocked')
      post({ type: 'key', key: opened.key })
      return true
    },

    async lock() {
      if (protectionNow() !== 'password') return
      applyLock()
      post({ type: 'locked' })
    },

    async update(fn) {
      const requestedRevision = keyRevision
      return withVaultWrite(async () => {
        if (requestedRevision !== keyRevision) throw new VaultLockedError()
        const observed = observeVault()
        const blob = observed.blob
        const activeKey = key
        if (!blob || !activeKey) throw new VaultLockedError()
        const current = await openVault(activeKey, blob)
        if (!observed.current() || activeKey !== key) throw new VaultLockedError()
        if (!current) {
          dropKey()
          emit('locked')
          throw new VaultLockedError()
        }
        const next = fn(current)
        const rev = (blob.rev ?? 0) + 1
        const updated = await sealVault(activeKey, blob.kdf, next, rev, blob.check)
        if (!observed.current() || activeKey !== key) throw new VaultLockedError()
        writeBlob(updated)
        setSnapshot({ data: next })
        emit('changed')
        post({ type: 'changed', rev })
        return next
      })
    },

    async verify(password) {
      return (await openWithPassword(password, readBlob())) !== null
    },

    async setPassword(password) {
      const requestedRevision = keyRevision
      await withVaultWrite(async () => {
        if (requestedRevision !== keyRevision) throw new VaultLockedError()
        const observed = observeVault()
        const blob = observed.blob
        if (!blob || !key) throw new VaultLockedError()
        const data = await openVault(key, blob)
        if (!data) throw new VaultLockedError()
        const kdf = newKdf(opts.iterations)
        const newKey = await deriveKey(password, kdf)
        const current = await reseal(newKey, kdf, data, observed)
        await env.keys.remove()
        if (!current()) throw new VaultLockedError()
        env.storage.set(PASSWORD_ASKED_KEY, 'done')
        clearQuestion()
        becomeUnlocked(newKey, data, 'changed')
        // Other tabs stay unlocked with the new key.
        post({ type: 'key', key: newKey })
      })
    },

    async changePassword(current, next) {
      const requestedRevision = keyRevision
      return withVaultWrite(async () => {
        if (requestedRevision !== keyRevision) return false
        const observed = observeVault()
        const opened = await openWithPassword(current, observed.blob)
        if (!opened) return false
        const kdf = newKdf(opts.iterations)
        const newKey = await deriveKey(next, kdf)
        const stillCurrent = await reseal(newKey, kdf, opened.data, observed)
        if (!stillCurrent()) return false
        becomeUnlocked(newKey, opened.data, 'changed')
        post({ type: 'key', key: newKey })
        return true
      })
    },

    async removePassword(current) {
      const requestedRevision = keyRevision
      return withVaultWrite(async () => {
        if (requestedRevision !== keyRevision) return false
        const observed = observeVault()
        const opened = await openWithPassword(current, observed.blob)
        if (!opened || !observed.current()) return false
        const result = await writeDeviceVault(opened.data, observed)
        if (!result.current()) return false
        env.storage.set(PASSWORD_ASKED_KEY, 'done')
        clearQuestion()
        becomeUnlocked(result.newKey, opened.data, 'changed')
        // Other tabs pick up the new device key from IndexedDB when they see the change.
        post({ type: 'changed', rev: readBlob()?.rev ?? 0 })
        return true
      })
    },

    async answerPasswordQuestion(choice) {
      const password = questionPassword
      if (choice === 'remove' && password) {
        if (await store.removePassword(password)) return
      }
      env.storage.set(PASSWORD_ASKED_KEY, 'done')
      clearQuestion()
    },

    forget() {
      if (pendingForget) return pendingForget
      pendingForget = withVaultWrite(async () => {
        if (!env.storage.remove(VAULT_KEY) || env.storage.get(VAULT_KEY) !== null)
          throw new Error('The saved workspace vault could not be removed from browser storage')
        env.storage.remove(LEGACY_MODE_KEY)
        env.storage.remove(PASSWORD_ASKED_KEY)
        await env.keys.remove()
        post({ type: 'forget' })
      }).finally(() => { pendingForget = null })
      applyForget()
      return pendingForget
    },

    async exportFile(password) {
      const data = snapshot.status === 'unlocked' ? snapshot.data : null
      if (!data) throw new VaultLockedError()
      const kdf = newKdf(opts.iterations)
      return sealExport(await deriveKey(password, kdf), kdf, data)
    },

    async adopt(data) {
      const newKey = await sealUnderDeviceKey(data)
      env.storage.remove(LEGACY_MODE_KEY)
      env.storage.remove(PASSWORD_ASKED_KEY)
      questionPassword = null
      becomeUnlocked(newKey, data, 'unlocked')
      post({ type: 'changed', rev: readBlob()?.rev ?? 0 })
    },

    dispose() {
      unsubscribe.forEach((u) => u?.())
    },
  }
  return store
}

// ---- the tab's vault ------------------------------------------------------------

let instance: VaultStore | null = null

export function getVault(): VaultStore {
  instance ??= createVaultStore(browserEnv())
  return instance
}

/** Tests start every case with a fresh store (and may pass a fake environment). */
export function resetVaultForTests(store: VaultStore | null = null) {
  instance?.dispose()
  instance = store
}

/** The vault state of this tab, re-rendered on changes from any tab. */
export function useVault(): VaultSnapshot & { vault: VaultStore } {
  const vault = getVault()
  const snapshot = useSyncExternalStore(vault.subscribe, vault.getSnapshot)
  return { ...snapshot, vault }
}
