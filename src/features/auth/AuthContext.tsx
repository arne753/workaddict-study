import { useQueryClient } from '@tanstack/react-query'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { Member } from '../../domain/types'
import {
  clearBlobCache,
  createGitHubAdapter,
  isStorageError,
  parseRepo,
  type StorageAdapter,
} from '../../storage'
import { hasValidatedPrivateHistoryAccess } from '../../storage/github/githubAdapter'
import { createPrivateStudyCache, purgePrivateStudyCache } from '../profiles/privateStudyCache'
import {
  emptyVault,
  mostRecentProfile,
  profileForRepo,
  removeProfile as removeFromVault,
  replaceToken,
  saveProfile,
  setRejected,
  tokenOf,
  touchProfile,
  type NewToken,
  type VaultData,
  type VaultProfile,
} from '../profiles/vault'
import { getVault, VaultLockedError, type VaultStore } from '../profiles/vaultStore'
import { VAULT_KEY } from '../profiles/vaultSync'
import { onAuthExpired } from './authEvents'
import { cloudAdapter, cloudOrigin, labMode, labSession, logoutCloud } from '../data/cloud'
import { createDemoAdapter } from './demoData'
import {
  clearLegacySession,
  clearTabSession,
  getActiveProfile,
  loadLegacySession,
  loadTabSession,
  saveTabSession,
  servesAnyOwner,
  setActiveProfile,
  tokenKind,
  type Session,
} from './session'
import { signInAttempt } from './signInAttempt'

export type LogoutReason = 'sessionExpired' | 'unreachable' | 'tokenRejected'

export type AuthState =
  | { status: 'loading' }
  | { status: 'loggedOut'; reason?: LogoutReason }
  | {
      status: 'ready'
      session: Session
      adapter: StorageAdapter
      user: Member
      /** Set for a saved profile; missing for tab-only, legacy and demo sessions. */
      profileId?: string
      /**
       * A plaintext session remembered by an earlier version that could not be moved into the
       * vault yet (IndexedDB unavailable); the next visit tries again.
       */
      legacy?: boolean
      /** "Stay signed in" was asked for, but this browser cannot store the key: tab only. */
      notSaved?: boolean
    }

export type ReadyState = Extract<AuthState, { status: 'ready' }>

export interface SaveAsProfile {
  /** GitHub login of the token's user, from the sign-in check. */
  login: string
  /** Replace the token of this profile instead of adding one (design D9). */
  replaceProfileId?: string
}

export interface AuthContextValue {
  state: AuthState
  /**
   * Opens a session; credentials must already be validated (see checkLogin). With `save`, the
   * session becomes a profile in the vault (creating a device-key vault when there is none),
   * otherwise it lasts for this tab only. Throws `VaultLockedError` for a locked password vault.
   */
  login(session: Session, save: SaveAsProfile | false): Promise<void>
  /** Ends a tab-only, legacy or demo session. */
  logout(reason?: 'sessionExpired'): Promise<void>
  /** Opens a saved profile in this tab; throws when it cannot be opened. */
  switchProfile(id: string): Promise<void>
  /** Locks a password vault in every tab. */
  lock(): Promise<void>
  removeProfile(id: string): Promise<void>
  /** Saves the current tab-only or legacy session as a profile; deletes the plaintext session. */
  saveCurrentAsProfile(): Promise<void>
}

/** Exported for tests, which provide a ready session directly. */
export const AuthContext = createContext<AuthContextValue | null>(null)

const studyCaches = new WeakMap<StorageAdapter, ReturnType<typeof createPrivateStudyCache>>()

function createAdapter(session: Session, requireExistingBranch: boolean): StorageAdapter {
  if (labMode && session.mode === 'demo') throw new Error('D1 sandbox requires a fixture account')
  if (session.mode === 'demo') return createDemoAdapter()
  const cache = createPrivateStudyCache()
  if (cloudOrigin) {
    const adapter = cloudAdapter(session, cache)
    studyCaches.set(adapter, cache)
    return adapter
  }
  const repo = parseRepo(session.repo)!
  const adapter = createGitHubAdapter({
    token: session.token,
    ...repo,
    branch: session.branch,
    requireExistingBranch,
    cache,
  })
  studyCaches.set(adapter, cache)
  return adapter
}

async function open(session: Session, requireExistingBranch = false): Promise<ReadyState> {
  const adapter = createAdapter(session, requireExistingBranch)
  const [, user] = await Promise.all([adapter.init(), adapter.getCurrentUser()])
  return { status: 'ready', session, adapter, user }
}

async function completeSavedSession(ready: ReadyState, profileId: string, vault: VaultStore, current: () => boolean, complete: () => void) {
  const { session, user, adapter } = ready
  if (session.mode !== 'github') return false
  const cache = studyCaches.get(adapter)
  const identity = [user.login.toLowerCase(), session.repo.toLowerCase(), session.branch] as const
  const saved = () => {
    const snapshot = vault.getSnapshot()
    const data = snapshot.data
    if (snapshot.status !== 'unlocked' || !data) return false
    const profile = data.profiles.find(({ id }) => id === profileId)
    if (!profile || profile.repo.toLowerCase() !== identity[1] || profile.branch !== identity[2]) return false
    const token = tokenOf(data, profile)
    return Boolean(token && !token.rejected && token.token === session.token && token.login.toLowerCase() === identity[0])
  }
  if (!current() || !saved()) return false
  let operationAllowsCache = current
  if (cache && !adapter.readOnly && (cloudOrigin || hasValidatedPrivateHistoryAccess(adapter))) {
    await cache.activate({ identity, allowed: () => saved() && operationAllowsCache(),
      seal: (context, text) => vault.sealStudyCache(context, text),
      open: (context, ciphertext) => vault.openStudyCache(context, ciphertext),
    })
  }
  const committed = current() && saved()
  operationAllowsCache = () => committed
  if (committed) complete()
  return committed
}

function profileSession(data: VaultData, profile: VaultProfile): Session | null {
  const token = tokenOf(data, profile)
  if (!token) return null
  return {
    mode: 'github',
    token: token.token,
    repo: profile.repo,
    branch: profile.branch,
    ...(token.scopes ? { scopes: token.scopes } : {}),
    ...(profile.ownerType ? { ownerType: profile.ownerType } : {}),
  }
}

/**
 * The vault entry for a checked token. Classic and app tokens belong to their user, not the repo
 * owner.
 */
function tokenEntry(session: Extract<Session, { mode: 'github' }>, login: string): NewToken {
  const kind = tokenKind(session.token)
  return {
    token: session.token,
    owner: servesAnyOwner(kind) ? login : parseRepo(session.repo)!.owner,
    login,
    kind,
    ...(session.scopes ? { scopes: session.scopes } : {}),
  }
}

function hasStoredSession(): boolean {
  try {
    return labMode || !!(loadTabSession() ?? loadLegacySession() ?? localStorage.getItem(VAULT_KEY))
  } catch {
    return false
  }
}

/** Repository content stays on disk only while the vault opens without a prompt. */

/**
 * Saves a profile with `apply`: into the unlocked vault, or into a new device-key vault when there
 * is none (or it cannot be read any more).
 */
async function saveToVault(apply: (d: VaultData) => VaultData): Promise<void> {
  const vault = getVault()
  const { status } = vault.getSnapshot()
  if (status === 'unlocked') await vault.update(apply)
  else if (status === 'none' || status === 'unreadable') await vault.create(apply(emptyVault()))
  else throw new VaultLockedError()
}

/** The vault change that saves `session` as a profile (or replaces a profile's token). */
function profileApply(
  session: Extract<Session, { mode: 'github' }>,
  login: string,
  replaceProfileId?: string,
) {
  const token = tokenEntry(session, login)
  const result = { profileId: replaceProfileId ?? '' }
  const apply = (d: VaultData): VaultData => {
    if (cloudOrigin) {
      // saveProfile also replaces by repository on ordinary saved sign-in.
      // Check inside the vault update so a concurrent profile change is seen.
      const expected = replaceProfileId
        ? d.profiles.find((p) => p.id === replaceProfileId)
        : profileForRepo(d, session.repo)
      if ((replaceProfileId && !expected) || (expected && (
        expected.repo.toLowerCase() !== session.repo.toLowerCase() ||
        expected.branch !== session.branch ||
        tokenOf(d, expected)?.login.toLowerCase() !== login.toLowerCase()
      ))) throw new Error('Workspace identity changed')
    }
    if (replaceProfileId) return replaceToken(d, replaceProfileId, token)
    const [data, id] = saveProfile(
      d,
      { repo: session.repo, branch: session.branch, ownerType: session.ownerType },
      token,
    )
    result.profileId = id
    return data
  }
  return { apply, result }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const vault = getVault()
  const [state, setStateRaw] = useState<AuthState>(() =>
    hasStoredSession() ? { status: 'loading' } : { status: 'loggedOut' },
  )
  // Vault events arrive outside React; they need the current state.
  const stateRef = useRef(state)
  const sessionRevision = useRef(0)
  const beginSessionChange = useCallback(() => {
    const revision = ++sessionRevision.current
    return () => revision === sessionRevision.current
  }, [])
  const setState = useCallback((s: AuthState) => {
    const previous = stateRef.current
    if (previous.status === 'ready' && (s.status !== 'ready' || s.adapter !== previous.adapter)) studyCaches.get(previous.adapter)?.disable()
    stateRef.current = s
    setStateRaw(s)
  }, [])

  const signOutTab = useCallback(
    (reason?: LogoutReason) => {
      sessionRevision.current += 1
      setActiveProfile(null)
      signInAttempt.clear()
      queryClient.clear()
      setState({ status: 'loggedOut', reason })
      void purgePrivateStudyCache()
    },
    [queryClient, setState],
  )

  /**
   * Opens a profile. When GitHub rejects its token, the token is marked "Token rejected" in the
   * vault and the error is rethrown (design D9).
   */
  const openProfile = useCallback(
    async (profile: VaultProfile, current = beginSessionChange(), requireExistingBranch = false) => {
      const data = vault.getSnapshot().data
      const session = data && profileSession(data, profile)
      if (!session || session.mode !== 'github') throw new Error('Profile not found')
      let next: ReadyState
      try {
        next = await open(session, requireExistingBranch)
      } catch (e) {
        if (current() && isStorageError(e, 'auth')) {
          await vault.update((d) => setRejected(d, session.token, true)).catch(() => {})
        }
        throw e
      }
      const completed = await completeSavedSession(next, profile.id, vault, current, () => {
        queryClient.clear()
        clearTabSession()
        setActiveProfile(profile.id)
        setState({ ...next, profileId: profile.id })
        void vault.update((d) => touchProfile(d, profile.id)).catch(() => {})
      })
      if (!completed && current() && stateRef.current.status === 'loading') setState({ status: 'loggedOut' })
    },
    [vault, queryClient, beginSessionChange, setState],
  )

  /** Startup or a failed open: what the start page should show. */
  const openFailed = useCallback(
    (e: unknown) => {
      if (isStorageError(e, 'auth')) signOutTab('tokenRejected')
      else if (isStorageError(e, 'notFound')) signOutTab('sessionExpired')
      else setState({ status: 'loggedOut', reason: 'unreachable' })
    },
    [signOutTab, setState],
  )

  // Restore a session on startup: tab session → active profile → most recent profile → legacy
  // plaintext session → signed out (design D5).
  useEffect(() => {
    let cancelled = false
    const operation = beginSessionChange()
    const current = () => !cancelled && operation()
    void (async () => {
      const tab = labMode ? labSession() : loadTabSession()
      await vault.init()
      const snap = vault.getSnapshot()
      const legacy = snap.status === 'none' ? loadLegacySession() : null
      void clearBlobCache()
      if (!current()) return

      if (tab) {
        try {
          const next = await open(tab)
          if (current()) setState(next)
        } catch (e) {
          if (!current()) return
          if (isStorageError(e, 'auth') || isStorageError(e, 'notFound')) {
            clearTabSession()
            signOutTab('sessionExpired')
          } else setState({ status: 'loggedOut', reason: 'unreachable' })
        }
        return
      }

      if (snap.status === 'unlocked' && snap.data) {
        const active = getActiveProfile()
        const profile =
          snap.data.profiles.find((p) => p.id === active) ?? mostRecentProfile(snap.data)
        if (!profile) return setState({ status: 'loggedOut' })
        try {
          await openProfile(profile, current)
        } catch (e) {
          if (current()) openFailed(e)
        }
        return
      }

      if (legacy) {
        let next: ReadyState
        try {
          next = await open(legacy)
        } catch (e) {
          if (!current()) return
          if (isStorageError(e, 'auth') || isStorageError(e, 'notFound')) {
            clearLegacySession()
            void clearBlobCache()
            signOutTab('sessionExpired')
          } else setState({ status: 'loggedOut', reason: 'unreachable' })
          return
        }
        if (!current()) return
        // Move the plaintext session into a device-key vault without asking (design D5).
        if (legacy.mode === 'github') {
          const { apply, result } = profileApply(legacy, next.user.login)
          try {
            await vault.create(apply(emptyVault()))
          } catch {
            // IndexedDB cannot store the key: keep the plaintext session until a later visit.
            if (current()) setState({ ...next, legacy: true })
            return
          }
          if (current()) clearLegacySession()
          const completed = await completeSavedSession(next, result.profileId, vault, current, () => {
            setActiveProfile(result.profileId)
            setState({ ...next, profileId: result.profileId })
          })
          if (!completed && current()) setState({ status: 'loggedOut' })
          return
        }
        if (current()) setState({ ...next, legacy: true })
        return
      }

      setState({ status: 'loggedOut' })
    })()
    return () => {
      cancelled = true
    }
  }, [vault, beginSessionChange, openProfile, openFailed, signOutTab, setState])

  // Lock, forget and profile changes from this or another tab.
  useEffect(
    () =>
      vault.onEvent((event) => {
        const s = stateRef.current
        const profileId = s.status === 'ready' ? s.profileId : undefined
        if (event === 'forgotten') {
          clearTabSession()
          if (s.status !== 'loggedOut') signOutTab()
          else {
            sessionRevision.current += 1
            void purgePrivateStudyCache()
          }
          return
        }
        if (event === 'locked') {
          if (profileId || s.status === 'loading') {
            const active = profileId ?? getActiveProfile()
            signOutTab()
            setActiveProfile(active)
          } else {
            sessionRevision.current += 1
            void purgePrivateStudyCache()
          }
          return
        }
        if (!profileId || s.status !== 'ready') return
        if (event === 'changed') {
          const data = vault.getSnapshot().data
          const profile = data?.profiles.find((p) => p.id === profileId)
          if (!data || !profile) return signOutTab()
          const token = tokenOf(data, profile)
          if (!token || token.rejected) return signOutTab('tokenRejected')
          // Token replaced in another tab: reopen with the new one.
          const session = profileSession(data, profile)
          if (session?.mode === 'github' && s.session.mode === 'github') {
            if (session.token !== s.session.token || session.repo !== s.session.repo || session.branch !== s.session.branch) {
              const current = beginSessionChange()
              setState({ status: 'loading' })
              queryClient.clear()
              void openProfile(profile, current, true).catch((error: unknown) => { if (current()) openFailed(error) })
            }
          }
        }
      }),
    [vault, beginSessionChange, openProfile, openFailed, queryClient, setState, signOutTab],
  )

  const logout = useCallback(
    async (reason?: 'sessionExpired') => {
      const s = stateRef.current
      clearTabSession()
      if (s.status === 'ready') logoutCloud(s.adapter)
      if (s.status === 'ready' && s.legacy) clearLegacySession()
      signOutTab(reason)
      await clearBlobCache()
    },
    [signOutTab],
  )

  // GitHub rejected the token during use.
  useEffect(
    () =>
      onAuthExpired((adapter, workspaceRevoked) => {
        const s = stateRef.current
        if (s.status !== 'ready' || (adapter && adapter !== s.adapter)) return
        if (!workspaceRevoked && s.profileId && s.session.mode === 'github') {
          const token = s.session.token
          signOutTab('tokenRejected')
          void vault.update((d) => setRejected(d, token, true)).catch(() => {})
        } else {
          void logout('sessionExpired')
        }
      }),
    [vault, logout, signOutTab],
  )

  const login = useCallback(
    async (session: Session, save: SaveAsProfile | false) => {
      const current = beginSessionChange()
      if (session.mode === 'demo' || !save) {
        const next = await open(session)
        if (!current()) return
        if (session.mode === 'github') saveTabSession(session)
        setActiveProfile(null)
        queryClient.clear()
        setState(next)
        return
      }
      const { status } = vault.getSnapshot()
      if (status === 'locked') throw new VaultLockedError()
      const creates = status !== 'unlocked'
      const saved = save.replaceProfileId && vault.getSnapshot().data?.profiles.find(({ id }) => id === save.replaceProfileId)
      if (save.replaceProfileId && (!saved || saved.repo.toLowerCase() !== session.repo.toLowerCase())) {
        throw new Error('Saved workspace does not match this repository')
      }
      const target = saved ? { ...session, repo: saved.repo, branch: saved.branch } : session
      const next = await open(target, Boolean(saved))
      if (!current()) return
      if (cloudOrigin && next.user.login.toLowerCase() !== save.login.toLowerCase()) throw new Error('Workspace identity changed')
      const { apply, result } = profileApply(target, save.login, save.replaceProfileId)
      try {
        await saveToVault(apply)
      } catch (e) {
        if (!current()) return
        if (!creates || e instanceof VaultLockedError) throw e
        // The browser cannot store a key (IndexedDB unavailable): this tab only, with a note.
        saveTabSession(session)
        setActiveProfile(null)
        signInAttempt.clear()
        queryClient.clear()
        setState({ ...next, notSaved: true })
        return
      }
      const completed = await completeSavedSession(next, result.profileId, vault, current, () => {
        clearTabSession()
        setActiveProfile(result.profileId)
        signInAttempt.clear()
        queryClient.clear()
        setState({ ...next, profileId: result.profileId })
      })
      if (!completed && current()) throw new VaultLockedError()
    },
    [vault, beginSessionChange, queryClient, setState],
  )

  const switchProfile = useCallback(
    async (id: string) => {
      const profile = vault.getSnapshot().data?.profiles.find((p) => p.id === id)
      if (!profile) throw new Error('Profile not found')
      const current = beginSessionChange()
      try {
        await openProfile(profile, current)
      } catch (e) {
        // The token is now marked rejected; a tab without a session shows the picker.
        if (current() && stateRef.current.status !== 'ready') openFailed(e)
        throw e
      }
    },
    [vault, beginSessionChange, openProfile, openFailed],
  )

  const lock = useCallback(async () => {
    await vault.lock()
    // Content cached while the vault had no password may still be on disk.
    await clearBlobCache()
  }, [vault])

  const removeProfile = useCallback(
    async (id: string) => {
      const data = await vault.update((d) => removeFromVault(d, id))
      const s = stateRef.current
      if (s.status !== 'ready' || s.profileId !== id) return
      const next = mostRecentProfile(data)
      if (!next) return signOutTab()
      try {
        await openProfile(next)
      } catch {
        signOutTab()
      }
    },
    [vault, openProfile, signOutTab],
  )


  const saveCurrentAsProfile = useCallback(async () => {
    const s = stateRef.current
    if (s.status !== 'ready' || s.session.mode !== 'github' || s.profileId) return
    const operation = beginSessionChange()
    const current = () => operation() && stateRef.current === s
    const { apply, result } = profileApply(s.session, s.user.login)
    await saveToVault(apply)
    await completeSavedSession(s, result.profileId, vault, current, () => {
      clearTabSession()
      if (s.legacy) clearLegacySession()
      setActiveProfile(result.profileId)
      setState({ ...s, profileId: result.profileId, legacy: false, notSaved: false })
    })
  }, [beginSessionChange, setState, vault])

  const value = useMemo(
    () => ({
      state,
      login,
      logout,
      switchProfile,
      lock,
      removeProfile,
      saveCurrentAsProfile,
    }),
    [state, login, logout, switchProfile, lock, removeProfile, saveCurrentAsProfile],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth outside AuthProvider')
  return ctx
}

/** Session data for pages behind the login guard. */
export function useSessionData() {
  const { state } = useAuth()
  if (state.status !== 'ready') throw new Error('useSessionData requires a ready session')
  return state
}
