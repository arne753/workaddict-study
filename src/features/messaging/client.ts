import { cloudConnected, cloudOrigin, messagingLease } from '../data/cloud'
import { configuredMessagingOrigin } from '../../config/messaging'

export const messagingPreviewMode = import.meta.env.MODE === 'study-preview' ? 'simulated'
  : import.meta.env.MODE === 'study-messaging-test' ? 'backend' : null
export const messagingOrigin = cloudOrigin ?? configuredMessagingOrigin(import.meta.env.MODE, import.meta.env.VITE_MESSAGING_ORIGIN)

const retention = 7 * 24 * 60 * 60 * 1000
const storageKey = 'workaddict.syntheticMessaging.v1'
export const syntheticAccounts = ['you', 'sam', 'kim', 'alex', 'riley'] as const
export type SyntheticAccount = typeof syntheticAccounts[number]
export type Inbox = { login: string; peers: { login: string; unread: number }[]; dashboardRoster?: 'study-demo' }
export type Message = {
  id: string; sender: string; recipient: string; body: string
  sentAt: number; expiresAt: number; replyTo: string | null
  unread?: number
}
export type SendMessage = { id: string; peer: string; text: string; replyTo: string | null; attemptedAt: number }
export function newSend(peer: string, text: string, replyTo: string | null): SendMessage {
  return { id: crypto.randomUUID(), peer, text, replyTo, attemptedAt: Date.now() }
}
export interface MessagingClient {
  inbox(signal?: AbortSignal): Promise<Inbox>
  thread(peer: string, signal?: AbortSignal): Promise<Message[]>
  send(input: SendMessage): Promise<Message>
  markRead(peer: string, ids: string[], signal?: AbortSignal): Promise<void>
  now(): number
  pollDelay?(interval: number): number
}

export class MessageError extends Error {
  constructor(readonly status: number, readonly retryAfterMs = status === 429 ? 60_000 : undefined) { super('Messaging request failed') }
}

export const isMessageAccessError = (error: unknown) =>
  error instanceof MessageError && [401, 403, 404].includes(error.status)

async function requestJson<Result>(base: string, path: string, credential: string, body?: unknown, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(10_000)
  const response = await fetch(`${base}/api/messages/${path}`, {
    method: body === undefined ? 'GET' : 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { Authorization: `Bearer ${credential}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) {
    const header = response.headers.get('Retry-After')?.trim()
    const wait = header && /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header ?? '') - Date.now()
    throw new MessageError(response.status, Number.isFinite(wait) ? Math.max(1000, wait) : undefined)
  }
  return response.json() as Promise<Result>
}

type Transport = <Result>(path: string, body?: unknown, signal?: AbortSignal) => Promise<Result>
function clientFrom(transport: Transport): MessagingClient {
  const cooldowns = new Map<'read' | 'send', { status: number; until: number }>()
  let reducedReadsUntil = 0
  const request: Transport = async (path, body, signal) => {
    signal?.throwIfAborted()
    const bucket = path === 'thread' && body !== undefined ? 'send' : 'read'
    const remaining = cooldowns.get(bucket)
    const now = performance.now()
    if (remaining && remaining.until > now) throw new MessageError(remaining.status, remaining.until - now)
    try { return await transport(path, body, signal) }
    catch (error) {
      if (bucket === 'read' && error instanceof MessageError && error.status === 429) {
        reducedReadsUntil = performance.now() + 10 * 60_000
      }
      if (error instanceof MessageError && error.retryAfterMs) {
        const until = performance.now() + error.retryAfterMs
        if (until > (cooldowns.get(bucket)?.until ?? 0)) cooldowns.set(bucket, { status: error.status, until })
      }
      throw error
    }
  }
  return {
    inbox: (signal) => request('inbox', undefined, signal),
    thread: async (peer, signal) => (await request<{ messages: Message[] }>(`thread?peer=${encodeURIComponent(peer)}`, undefined, signal)).messages,
    send: (body) => request('thread', body),
    markRead: async (peer, ids, signal) => { await request('read', { peer, ids }, signal) },
    now: Date.now,
    pollDelay: (interval) => performance.now() < reducedReadsUntil ? interval * 2.5 : interval,
  }
}

export function backendClient(testKey: string): MessagingClient {
  return clientFrom(async (path, body, signal) => {
    if (messagingPreviewMode !== 'backend' || !/^wdm_test_[0-9a-f]{64}$/.test(testKey)) throw new MessageError(401)
    return requestJson('', path, testKey, body, signal)
  })
}

export function sessionMessagingClient(session: { token: string; repo: string; branch: string }, login: string): MessagingClient | null {
  if (!messagingOrigin) return null
  if (cloudOrigin) {
    const client = clientFrom(async (path, body, signal) =>
      requestJson(cloudOrigin!, path, await messagingLease(session), body, signal))
    return { ...client, pollDelay: (interval) => interval < 10_000 ? 30_000 : cloudConnected(session) ? 600_000 : 120_000 }
  }
  const base = messagingOrigin
  type Lease = { session: string; expiresAt: number }
  let lease: Lease | undefined
  let issuing: Promise<Lease> | undefined
  let throttled: { status: number; until: number } | undefined
  function acquire() {
    const now = performance.now()
    if (lease && lease.expiresAt > now) return Promise.resolve(lease)
    if (throttled && throttled.until > now) return Promise.reject(new MessageError(throttled.status, throttled.until - now))
    issuing ??= (async () => {
      const start = performance.now()
      const { token, repo, branch } = session
      const result = await requestJson<{ session: string; login: string; expiresInMs: number }>(base, 'session', token, { repo, branch })
      if (result.login !== login.toLowerCase() || !/^study-msg-v1\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]{43}$/.test(result.session) ||
          !Number.isSafeInteger(result.expiresInMs) || result.expiresInMs <= 0 || result.expiresInMs > 60_000) throw new MessageError(401)
      lease = { session: result.session, expiresAt: start + result.expiresInMs }
      return lease
    })().catch((error: unknown) => {
      if (error instanceof MessageError && error.retryAfterMs) {
        throttled = { status: error.status, until: performance.now() + error.retryAfterMs }
      }
      throw error
    }).finally(() => { issuing = undefined })
    return issuing
  }

  return clientFrom(async (path, body, signal) => {
    signal?.throwIfAborted()
    const current = await acquire()
    signal?.throwIfAborted()
    try { return await requestJson(base, path, current.session, body, signal) }
    catch (error) {
      if (!(error instanceof MessageError) || error.status !== 401) throw error
      signal?.throwIfAborted()
      if (lease === current) lease = undefined
      const renewed = await acquire()
      return requestJson(base, path, renewed.session, body, signal)
    }
  })
}

type SimulatedMessage = Message & { read: boolean }
type Simulation = { offset: number; messages: SimulatedMessage[] }

function saveSimulation(data: Simulation) {
  localStorage.setItem(storageKey, JSON.stringify(data))
  window.dispatchEvent(new Event(storageKey))
}

function simulation(): Simulation {
  const saved = localStorage.getItem(storageKey)
  if (saved) return JSON.parse(saved) as Simulation
  const now = Date.now()
  function seed(sender: string, recipient: string, body: string, age: number, replyTo: string | null = null) {
    const id = crypto.randomUUID()
    return { id, sender, recipient, body, sentAt: now - age, expiresAt: now - age + retention, read: false, replyTo }
  }
  const first = seed('sam', 'you', 'I left the thermodynamics practice set in the study folder. Want to compare answers later?', 2_400_000)
  const data = { offset: 0, messages: [
    first,
    seed('you', 'sam', 'Yes! I’ll finish question four before lunch.', 1_800_000, first.id),
    seed('kim', 'you', 'Quick reminder: the mock exam starts at 10 tomorrow.', 1_200_000),
  ] }
  localStorage.setItem(storageKey, JSON.stringify(data))
  return data
}

function visibleSimulation() {
  const data = simulation()
  const now = Date.now() + data.offset
  const active = data.messages.filter((message) => message.expiresAt > now)
  if (active.length !== data.messages.length) {
    const known = new Set(active.map(({ id }) => id))
    data.messages = active.map((message) => ({ ...message,
      replyTo: message.replyTo && known.has(message.replyTo) ? message.replyTo : null,
    }))
    localStorage.setItem(storageKey, JSON.stringify(data))
  }
  return { data, now }
}

export function advanceSimulation() {
  const data = simulation()
  saveSimulation({ ...data, offset: data.offset + retention })
}

export function subscribeToSimulation(refresh: () => void) {
  const storage = (event: StorageEvent) => { if (!event.key || event.key === storageKey) refresh() }
  window.addEventListener('storage', storage)
  window.addEventListener(storageKey, refresh)
  return () => {
    window.removeEventListener('storage', storage)
    window.removeEventListener(storageKey, refresh)
  }
}

export function simulatedClient(login: SyntheticAccount): MessagingClient {
  let offset = 0
  function snapshot() {
    const state = visibleSimulation()
    offset = state.data.offset
    return state
  }
  const eligible = (peer: string) => peer !== login && syntheticAccounts.some((account) => account === peer)
  const matches = (peer: string) => (message: Message) =>
    (message.sender === login && message.recipient === peer) || (message.sender === peer && message.recipient === login)
  return {
    inbox: async () => {
      const { data } = snapshot()
      return { login, dashboardRoster: 'study-demo', peers: syntheticAccounts.filter(eligible).map((peer) => ({
        login: peer, unread: data.messages.filter((message) =>
          message.sender === peer && message.recipient === login && !message.read).length,
      })) }
    },
    thread: async (peer) => eligible(peer) ? snapshot().data.messages.filter(matches(peer)).slice(-100)
      .map((message) => ({ ...message, unread: Number(message.recipient === login && !message.read) })) : [],
    send: async (input) => {
      const { id, peer, text, replyTo } = input
      if (!eligible(peer) || !text.trim() || text.includes('\0')) throw new MessageError(400)
      if (new TextEncoder().encode(JSON.stringify(input)).byteLength > 16_384) throw new MessageError(413)
      const { data, now } = snapshot()
      const existing = data.messages.find((message) => message.id === id)
      if (existing && existing.sender === login && existing.recipient === peer && existing.body === text && existing.replyTo === replyTo) return existing
      if (existing || (replyTo && !data.messages.some((message) => matches(peer)(message) && message.id === replyTo))) {
        throw new MessageError(409)
      }
      const message = { id, sender: login, recipient: peer, body: text, sentAt: now, expiresAt: now + retention, replyTo, read: false }
      data.messages.push(message)
      saveSimulation(data)
      return message
    },
    markRead: async (peer, ids) => {
      const { data } = snapshot()
      let changed = false
      data.messages.forEach((message) => {
        if (ids.includes(message.id) && message.sender === peer && message.recipient === login && !message.read) {
          message.read = true
          changed = true
        }
      })
      if (changed) saveSimulation(data)
    },
    now: () => Date.now() + offset,
  }
}
