import { useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, type FormEvent, type RefObject } from 'react'
import { Avatar } from '../../components/bits'
import { Icon } from '../../components/Icon'
import { memberName } from '../../domain/displayName'
import type { Member } from '../../domain/types'
import { useI18n } from '../../i18n'
import { advanceSimulation, isMessageAccessError, MessageError, newSend, syntheticAccounts, type Inbox, type Message,
  type MessagingClient, type SendMessage, type SyntheticAccount } from './client'
import { messagingPollMs, useMessagePoll } from './polling'

type DrawerProps = {
  live: boolean; simulated: boolean; account: SyntheticAccount; changeAccount: (account: SyntheticAccount) => void
  connected: boolean; connect: (key: string) => void; client: MessagingClient | null
  inbox?: Inbox; error?: string; accessDenied?: boolean; peer: string | null; pick: (peer: string | null) => void
  close: () => void; refresh: () => void; revision: number; scope: number; members: readonly Member[]
  denyAccess: () => void; acknowledgeRead: () => void
}

export default function MessageDrawer(props: DrawerProps) {
  const { live, simulated, account, changeAccount, connected, connect, client, inbox, error, accessDenied, close, refresh, scope } = props
  const title = useId()
  const drawer = useRef<HTMLDialogElement>(null)
  const [advanceError, setAdvanceError] = useState(false)
  useLayoutEffect(() => {
    const dialog = drawer.current
    const trigger = document.activeElement as HTMLElement | null
    dialog?.showModal()
    const viewport = window.visualViewport
    const fit = () => {
      if (!viewport) return
      dialog?.style.setProperty('--messages-viewport-height', `${viewport.height}px`)
      dialog?.style.setProperty('--messages-viewport-top', `${viewport.offsetTop}px`)
      dialog?.toggleAttribute('data-short-viewport', viewport.height < 330)
    }
    fit()
    viewport?.addEventListener('resize', fit)
    viewport?.addEventListener('scroll', fit)
    return () => {
      viewport?.removeEventListener('resize', fit)
      viewport?.removeEventListener('scroll', fit)
      dialog?.close()
      trigger?.focus({ preventScroll: true })
    }
  }, [])

  return <dialog ref={drawer} className="messages-drawer" aria-labelledby={title} onCancel={(event) => { event.preventDefault(); close() }}>
    <header className="messages-heading row">
      <h2 id={title}>Messages</h2>
      <button className="btn btn-ghost btn-icon messages-close" type="button" aria-label="Close messages" onClick={close}>
        <Icon name="x" />
      </button>
    </header>
    {simulated ? <div className="messages-test small">
      <div className="row messages-test-controls">
        <label>Try as <select className="select select-compact" value={account} onChange={(event) => {
          const next = syntheticAccounts.find((login) => login === event.target.value)
          if (next) changeAccount(next)
        }}>{syntheticAccounts.map((login) => <option key={login} value={login}>{login}</option>)}</select></label>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
          try { advanceSimulation(); setAdvanceError(false) } catch { setAdvanceError(true) }
        }}>Advance 7 days</button>
      </div>
      {advanceError && <p role="alert">Could not advance the preview clock.</p>}
    </div> : !live && connected && <div className="messages-test small row messages-test-controls">
      <span>{inbox ? `Testing as ${inbox.login}` : 'Synthetic test account'}</span>
      <button className="btn btn-ghost btn-sm" type="button" onClick={() => connect('')}>Disconnect</button>
    </div>}
    {!client && !live ? <Connect connect={connect} /> : !client || !inbox ? <div className="messages-list messages-empty" role={error ? 'alert' : 'status'}>
      <p>{error ?? 'Checking messages…'}</p>
      {error && !accessDenied && <button className="btn btn-sm" type="button" onClick={refresh}>Try again</button>}
    </div> : <Conversations key={`${scope}:${inbox.login}`} {...props} client={client} inbox={inbox} />}
    <footer className="messages-footer row small muted">
      <span>Messages expire after 7 days.</span>
      <details className="messages-privacy"><summary aria-label="Message privacy" title="Message privacy">ⓘ</summary>
        <p>{simulated ? 'Synthetic preview only. Use made-up text; messages are stored in this browser and are not private.'
          : `Only participants can read messages in the app. Infrastructure administrators can access stored messages. Messages are not end-to-end encrypted.${live ? '' : ' Use made-up text in this preview.'}`}</p>
      </details>
    </footer>
  </dialog>
}

function Connect({ connect }: { connect: (key: string) => void }) {
  const [key, setKey] = useState('')
  return <form className="messages-list messages-connect" onSubmit={(event) => { event.preventDefault(); connect(key.trim()); setKey('') }}>
    <label className="messages-key">Synthetic test key
      <input className="input" type="password" autoComplete="off" maxLength={73} value={key} onChange={(event) => setKey(event.target.value)} />
    </label>
    <p className="small muted">Use a preview key, never a GitHub token or password.</p>
    <button className="btn btn-primary" type="submit" disabled={!/^wdm_test_[0-9a-f]{64}$/.test(key.trim())}>Connect</button>
  </form>
}

type Delivery = { input: SendMessage; optimistic: Message; error?: string; retryAt?: number; canRetry?: boolean }
type Conversation = { messages?: Message[]; draft: string; reply: string | null; delivery?: Delivery; error?: string }
const emptyThread: Conversation = { draft: '', reply: null }
const badge = (count: number) => count > 99 ? '99+' : count

function Conversations({ client, inbox, peer, pick, error, refresh, revision, simulated, members, denyAccess, acknowledgeRead }:
  DrawerProps & { client: MessagingClient; inbox: Inbox }) {
  const [threads, setThreads] = useState<Record<string, Conversation>>({})
  const positions = useRef(new Map<string, number>())
  const generations = useRef(new Map<string, number>())
  const member = (login: string) => members.find((item) => item.login.toLowerCase() === login) ?? { login, avatarUrl: null }
  const selected = inbox.peers.find((item) => item.login === peer)
  if (selected) {
    const login = selected.login
    const patch = (update: (last: Conversation) => Conversation) => setThreads((previous) => ({
      ...previous, [login]: update(Object.hasOwn(previous, login) ? previous[login]! : emptyThread),
    }))
    return <Thread key={login} client={client} login={inbox.login} peer={member(login)} member={member}
      back={() => pick(null)} denyAccess={denyAccess} refreshInbox={refresh} revision={simulated ? revision : 0} acknowledgeRead={acknowledgeRead}
      state={Object.hasOwn(threads, login) ? threads[login]! : emptyThread} patch={patch} positions={positions} generations={generations} />
  }
  return <section className="messages-list messages-enter" aria-label="Conversations">
    {error && <div className="messages-feedback small" role="status">{error} <button type="button" className="btn btn-sm" onClick={refresh}>Retry</button></div>}
    {peer && <p className="small muted">This conversation is not available.</p>}
    <h3>Conversations</h3>
    {!inbox.peers.length && <p className="messages-empty">No other members can receive messages yet.</p>}
    {inbox.peers.map((item) => {
      const person = member(item.login)
      const count = error ? 0 : item.unread
      return <button key={item.login} className="btn messages-peer" type="button" data-unread={count > 0 || undefined}
        aria-label={count ? `${memberName(person)}, ${count} unread` : undefined}
        onClick={() => pick(item.login)}>
        <Avatar member={person} />
        <span className="messages-peer-name" title={`@${person.login}`}>{memberName(person)}</span>
        {count > 0 && <span className="messages-peer-unread" aria-hidden="true">{badge(count)}</span>}
      </button>
    })}
  </section>
}

function Thread({ client, login, peer, member, back, denyAccess, refreshInbox, revision, state, patch, positions, generations, acknowledgeRead }: {
  client: MessagingClient; login: string; peer: Member; member: (login: string) => Member; back: () => void
  denyAccess: () => void; refreshInbox: () => void; revision: number; acknowledgeRead: () => void
  state: Conversation; patch: (update: (last: Conversation) => Conversation) => void
  positions: RefObject<Map<string, number>>; generations: RefObject<Map<string, number>>
}) {
  const { lang, dateTime } = useI18n()
  const clockLabel = useMemo(() => new Intl.DateTimeFormat(lang, { hour: 'numeric', minute: '2-digit' }), [lang])
  const [retry, refresh] = useReducer((count: number) => count + 1, 0)
  const [wallTime, setWallTime] = useState(() => Date.now())
  const [away, setAway] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const compose = useRef<HTMLTextAreaElement>(null)
  const formId = useId()
  const pinned = useRef<boolean | undefined>(undefined)
  const historySize = useRef<{ width: number; height: number } | null>(null)
  const writing = useRef(false)
  const generation = () => generations.current.get(peer.login) ?? 0
  const advanceWrite = () => generations.current.set(peer.login, generation() + 1)
  const { messages, draft, reply, delivery, error } = state

  useMessagePoll(async (signal) => {
    const observed = generation()
    try {
      const result = await client.thread(peer.login, signal)
      if (signal.aborted || observed !== generation()) return
      patch((last) => ({ ...last, messages: result, error: undefined,
        delivery: result.some(({ id }) => id === last.delivery?.input.id) ? undefined : last.delivery,
      }))
      const unread = result.filter((message) => message.unread).map((message) => message.id)
      if (unread.length && pinned.current !== false && document.visibilityState === 'visible') {
        await client.markRead(peer.login, unread, signal)
        if (!signal.aborted) {
          const acknowledged = new Set(unread)
          patch((last) => ({ ...last, messages: last.messages?.map((message) =>
            acknowledged.has(message.id) ? { ...message, unread: 0 } : message) }))
          acknowledgeRead()
        }
      } else if (unread.some((id) => !messages?.some((message) => message.id === id))) {
        refreshInbox()
      }
    } catch (failure) {
      if (!signal.aborted) {
        const denied = isMessageAccessError(failure)
        patch((last) => denied ? { ...emptyThread, error: 'This conversation is no longer available.' }
          : { ...last, error: 'Could not refresh this conversation.' })
        if (failure instanceof MessageError && [401, 403].includes(failure.status)) denyAccess()
        else if (denied) refreshInbox()
      }
      throw failure
    }
  }, messagingPollMs.thread, true, revision + retry, client)

  const now = client.now()
  const active = messages?.filter((message) => message.expiresAt > now) ?? []
  const byId = new Map(active.map((message) => [message.id, message]))
  const nextExpiry = active.reduce((first, message) => Math.min(first, message.expiresAt), Infinity)
  const retryAt = delivery?.retryAt ?? 0
  const waitingToRetry = retryAt > wallTime
  useEffect(() => {
    const delay = Math.min(nextExpiry - client.now(), waitingToRetry ? retryAt - Date.now() : Infinity)
    if (!Number.isFinite(delay)) return
    const timer = setTimeout(() => setWallTime(Date.now()), Math.max(0, delay) + 1)
    return () => clearTimeout(timer)
  }, [client, nextExpiry, retryAt, waitingToRetry])
  const optimistic = delivery && delivery.optimistic.expiresAt > now && !byId.has(delivery.optimistic.id) ? delivery.optimistic : undefined
  const shown = optimistic ? [...active, optimistic] : active
  const latest = shown.at(-1)?.id
  useLayoutEffect(() => {
    if (!list.current) return
    pinned.current ??= !positions.current.has(peer.login)
    if (pinned.current) list.current.scrollTop = list.current.scrollHeight
    else list.current.scrollTop = positions.current.get(peer.login) ?? 0
  }, [latest, positions, peer.login])
  useEffect(() => {
    if (window.matchMedia('(pointer: fine)').matches) compose.current?.focus({ preventScroll: true })
  }, [])
  useLayoutEffect(() => {
    const history = list.current
    if (!history || typeof ResizeObserver === 'undefined') return
    const rememberSize = () => { historySize.current = { width: history.clientWidth, height: history.clientHeight } }
    rememberSize()
    const observer = new ResizeObserver(() => {
      rememberSize()
      if (pinned.current) history.scrollTop = history.scrollHeight
    })
    observer.observe(history)
    return () => { historySize.current = null; observer.disconnect() }
  }, [])

  async function send(attempt: Delivery) {
    if (writing.current || (attempt.retryAt ?? 0) > client.now()) return
    writing.current = true
    advanceWrite()
    patch((last) => ({ ...last, delivery: { input: attempt.input, optimistic: attempt.optimistic } }))
    try {
      const saved = await client.send(attempt.input)
      advanceWrite()
      patch((last) => ({ ...last, messages: [...(last.messages ?? []).filter((item) => item.id !== saved.id), saved], delivery: undefined }))
      refreshInbox()
    } catch (failure) {
      if (isMessageAccessError(failure)) {
        patch(() => ({ ...emptyThread, error: 'This conversation is no longer available.' }))
        if (failure instanceof MessageError && [401, 403].includes(failure.status)) denyAccess()
        else refreshInbox()
      } else {
        const status = failure instanceof MessageError ? failure.status : undefined
        const retryAt = failure instanceof MessageError && failure.retryAfterMs ? client.now() + failure.retryAfterMs : undefined
        patch((last) => last.messages?.some(({ id }) => id === attempt.input.id) ? last : ({ ...last,
          delivery: { ...attempt, retryAt, canRetry: status !== 413 && status !== 400 && status !== 409,
          error: status === 413 ? 'Message is too large.' : status === 429 ? 'Too many requests. Try again shortly.' : 'Message not sent.',
        } }))
      }
    } finally { writing.current = false }
  }

  const replyTo = reply ? byId.get(reply) : undefined
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = draft.trim()
    if (writing.current || delivery || !messages || !body) return
    const input = newSend(peer.login, body, replyTo?.id ?? null)
    patch((last) => ({ ...last, draft: '', reply: null }))
    void send({ input, optimistic: { id: input.id, sender: login, recipient: peer.login, body,
      sentAt: now, expiresAt: now + 7 * 86_400_000, replyTo: input.replyTo } })
  }
  const name = memberName(peer)
  return <section className="messages-thread messages-enter" aria-label={`Conversation with ${name}`}>
    <header className="row messages-thread-heading">
      <button type="button" className="btn btn-ghost" onClick={back}>← Conversations</button>
      <div className="row messages-thread-person" title={`@${peer.login}`}><Avatar member={peer} /><h3>{name}</h3></div>
    </header>
    <div className="messages-history" ref={list} role="log" aria-label={`Messages with ${name}`} onScroll={(event) => {
      const view = event.currentTarget
      const size = historySize.current
      if (size && (size.width !== view.clientWidth || size.height !== view.clientHeight)) return
      const hadScrolledAway = pinned.current === false
      pinned.current = view.scrollHeight - view.clientHeight - view.scrollTop < 80
      if (pinned.current) positions.current.delete(peer.login)
      else positions.current.set(peer.login, view.scrollTop)
      if (hadScrolledAway && pinned.current && active.some((message) => message.unread)) refresh()
      setAway(!pinned.current)
    }}>
      {!messages && !error && <p className="messages-empty" role="status">Loading conversation…</p>}
      {!!messages && !shown.length && <div className="messages-empty"><Avatar member={peer} /><p>No recent messages</p></div>}
      {shown.map((message) => {
        const parent = message.replyTo ? byId.get(message.replyTo) : undefined
        return <article className="messages-bubble" data-own={message.sender === login || undefined} key={message.id}>
          {message.replyTo && <blockquote>{parent ? <><strong>{memberName(member(parent.sender))}</strong> {parent.body}</> : 'Original message unavailable'}</blockquote>}
          <p>{message.body}</p>
          <div className="row muted small messages-bubble-meta">
            <time dateTime={new Date(message.sentAt).toISOString()} title={dateTime(message.sentAt)} aria-label={dateTime(message.sentAt)}>{clockLabel.format(message.sentAt)}</time>
            {message === optimistic ? <span role="status">{delivery?.error ? 'Not sent' : 'Sending…'}</span> :
              <button className="btn btn-ghost" type="button" onClick={() => {
                patch((last) => ({ ...last, reply: message.id })); compose.current?.focus({ preventScroll: true })
              }}>Reply</button>}
          </div>
        </article>
      })}
    </div>
    {away && <button type="button" className="btn btn-sm messages-latest" onClick={() => {
      if (!list.current) return
      pinned.current = true
      positions.current.delete(peer.login)
      list.current.scrollTop = list.current.scrollHeight
      setAway(false)
      if (active.some((message) => message.unread)) refresh()
    }}>Jump to latest ↓</button>}
    {error && <div className="messages-feedback small" role="status">{error} <button className="btn btn-sm" type="button" onClick={refresh}>Retry</button></div>}
    {delivery?.error && <div className="messages-feedback small" role="alert">
      <span>{delivery.error}</span>
      {delivery.canRetry && <button type="button" className="btn btn-sm" disabled={waitingToRetry}
        onClick={() => void send(delivery)}>Retry</button>}
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
        patch((last) => ({ ...last, delivery: undefined, draft: last.draft || delivery.input.text, reply: last.reply ?? delivery.input.replyTo }))
        compose.current?.focus({ preventScroll: true })
      }}>{draft ? 'Dismiss' : 'Edit message'}</button>
    </div>}
    <form className="messages-compose" onSubmit={submit}>
      {replyTo && <div className="row messages-reply"><span><strong>Replying to {memberName(member(replyTo.sender))}</strong> · {replyTo.body}</span>
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Cancel reply" onClick={() => patch((last) => ({ ...last, reply: null }))}><Icon name="x" size={15} /></button>
      </div>}
      <div className="messages-compose-row">
        <label className="visually-hidden" htmlFor={formId}>Message to {name}</label>
        <textarea id={formId} className="input" ref={compose} rows={2} placeholder="Write a message…"
          value={draft} onChange={(event) => {
            const value = event.target.value
            patch((last) => ({ ...last, draft: value }))
          }} onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
            if (window.matchMedia('(pointer: coarse)').matches) return
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }} />
        <button className="btn btn-primary" type="submit" disabled={!draft.trim() || Boolean(delivery) || !messages}>Send</button>
      </div>
    </form>
  </section>
}
