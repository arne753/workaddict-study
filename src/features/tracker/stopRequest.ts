import type { Session } from '../auth/session'
import type { TimerStopEdits } from '../../storage/types'
import { base64ToBytes, bytesToBase64 } from '../../storage/github/base64'
import { getVault } from '../profiles/vaultStore'
import { open, seal, type Sealed } from '../profiles/vaultCrypto'

export interface StopRequest {
  id: string
  timerId: string
  targetLogin?: string
  accepted?: boolean
  start: string
  end: string
  observedVersion?: string
  description?: string
  edits?: TimerStopEdits
}

export interface StopRequestState {
  request: StopRequest
  status: 'pending' | 'accepted' | 'delayed' | 'failed' | 'peer'
}

function parseStopRequest(value: string): StopRequestState | null {
  try {
    const state = JSON.parse(value) as StopRequestState | null
    const request = state?.request
    const timestamp = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value))
    if (!request || typeof request.id !== 'string' || typeof request.timerId !== 'string' ||
        !request.timerId || request.timerId === 'pending' ||
        !timestamp(request.start) || !timestamp(request.end) ||
        (request.observedVersion !== undefined && typeof request.observedVersion !== 'string') ||
        (request.description !== undefined && typeof request.description !== 'string') ||
        (request.edits !== undefined && (!request.edits || !timestamp(request.edits.start) ||
          (request.edits.projectId !== null && typeof request.edits.projectId !== 'string'))) ||
        (request.targetLogin !== undefined && typeof request.targetLogin !== 'string') ||
        !['pending', 'accepted', 'delayed', 'failed'].includes(state.status)) return null
    const { id, timerId, targetLogin, start, end, observedVersion, description, edits } = request
    return {
      status: state.status,
      request: { id, timerId, accepted: request.accepted === true || state.status === 'accepted' || state.status === 'delayed', targetLogin, start, end, observedVersion, description, edits: edits && { start: edits.start, projectId: edits.projectId } },
    }
  } catch {
    return null
  }
}

function sameStopRequest(a: StopRequest | undefined, b: StopRequest) {
  return a?.id === b.id
}

async function createStopJournal(session: Extract<Session, { mode: 'github' }>, login: string, profileId?: string, team = false) {
  const encoder = new TextEncoder()
  const scope = JSON.stringify([session.repo.toLowerCase(), session.branch, login.toLowerCase()])
  const suffix = team ? '.team' : ''
  if (profileId) {
    const vault = getVault()
    const context = 'timer-stop:v1:' + JSON.stringify([profileId, scope + suffix])
    return makeJournal('workaddict.timerStop.profile.' + profileId + suffix, async (text) => {
      const sealed = await vault.sealStudyCache(context, text)
      return sealed && { iv: bytesToBase64(sealed.iv), data: bytesToBase64(new Uint8Array(sealed.data)) }
    }, (sealed) => vault.openStudyCache(context, { iv: base64ToBytes(sealed.iv), data: base64ToBytes(sealed.data).buffer }))
  }
  const token = await crypto.subtle.importKey('raw', encoder.encode(session.token), 'HKDF', false, ['deriveKey', 'deriveBits'])
  const params = (purpose: string) => ({
    name: 'HKDF', hash: 'SHA-256', salt: encoder.encode('workaddict-timer-stop:v1'), info: encoder.encode(purpose + scope + suffix),
  })
  const [key, locator] = await Promise.all([
    crypto.subtle.deriveKey(params('request'), token, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
    crypto.subtle.deriveBits(params('location'), token, 128),
  ])
  const storageKey = 'workaddict.timerStop.' + bytesToBase64(new Uint8Array(locator))
  return makeJournal(storageKey, (text) => seal(key, text), (ciphertext) => open(key, ciphertext))
}

function makeJournal(
  storageKey: string,
  encrypt: (text: string) => Promise<Sealed | undefined>,
  decrypt: (ciphertext: Sealed) => Promise<string | undefined>,
) {
  async function decode(value: string | null) {
    try {
      const text = value ? await decrypt(JSON.parse(value)) : undefined
      return text ? parseStopRequest(text) : null
    } catch {
      return null
    }
  }

  function get() {
    try { return localStorage.getItem(storageKey) } catch { return null }
  }

  async function write(state: StopRequestState | null, expected?: StopRequest) {
    try {
      const previous = get()
      if (expected && !sameStopRequest((await decode(previous))?.request, expected)) return
      const next = state ? await encrypt(JSON.stringify(state)) : null
      if (expected && get() !== previous) return
      if (next) localStorage.setItem(storageKey, JSON.stringify(next))
      else if (next === null) localStorage.removeItem(storageKey)
    } catch {
      // The current page can still submit and retry when browser storage is unavailable.
    }
  }

  async function dismiss(request: StopRequest) {
    const previous = get()
    if (sameStopRequest((await decode(previous))?.request, request) && previous === get()) {
      try { localStorage.setItem(storageKey, 'dismissed') } catch { /* unavailable */ }
    }
  }

  return { storageKey, decode, current: get, read: () => decode(get()), write, dismiss }
}

const journals = new WeakMap<Session, Map<string, Promise<Awaited<ReturnType<typeof createStopJournal>> | null>>>()

export function stopJournal(session: Session, login: string, profileId?: string, team = false) {
  if (session.mode === 'demo') return Promise.resolve(null)
  let scoped = journals.get(session)
  if (!scoped) {
    scoped = new Map()
    journals.set(session, scoped)
  }
  const identity = JSON.stringify([login.toLowerCase(), profileId, team])
  let journal = scoped.get(identity)
  if (!journal) {
    journal = createStopJournal(session, login, profileId, team).catch(() => null)
    scoped.set(identity, journal)
  }
  return journal
}
