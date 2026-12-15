export const messagingPreviewMode = import.meta.env.MODE === 'study-preview' ? 'simulated'
  : import.meta.env.MODE === 'study-messaging-test' ? 'backend' : null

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
}

export class MessageError extends Error {
  constructor(readonly status: number, readonly retryAfterMs = 60_000) { super('Messaging request failed') }
}

export const isMessageAccessError = (error: unknown) =>
  error instanceof MessageError && [401, 403, 404].includes(error.status)

export function backendClient(testKey: string): MessagingClient {
  async function request<Result>(path: string, body?: unknown, signal?: AbortSignal): Promise<Result> {
    if (messagingPreviewMode !== 'backend' || !/^wdm_test_[0-9a-f]{64}$/.test(testKey)) throw new MessageError(401)
    const timeout = AbortSignal.timeout(10_000)
    const response = await fetch(`/api/messages/${path}`, {
      method: body === undefined ? 'GET' : 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { Authorization: `Bearer ${testKey}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!response.ok) {
      const seconds = Number(response.headers.get('Retry-After'))
      throw new MessageError(response.status, seconds > 0 ? Math.max(1000, seconds * 1000) : undefined)
    }
    return response.json() as Promise<Result>
  }
  return {
    inbox: (signal) => request('inbox', undefined, signal),
    thread: async (peer, signal) => (await request<{ messages: Message[] }>(`thread?peer=${encodeURIComponent(peer)}`, undefined, signal)).messages,
    send: (body) => request('thread', body),
    markRead: async (peer, ids, signal) => { await request('read', { peer, ids }, signal) },
    now: Date.now,
  }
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
