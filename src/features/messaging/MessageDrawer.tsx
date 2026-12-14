import { useEffect, useId, useReducer, useRef, useState, type FormEvent } from 'react'
import { Icon } from '../../components/Icon'
import { useI18n } from '../../i18n'
import { advanceSimulation, newSend, syntheticAccounts, type Inbox, type Message, type MessagingClient,
  type SendMessage, type SyntheticAccount } from './client'
import { useMessagePoll } from './polling'
import './messages.css'

type DrawerProps = {
  simulated: boolean; account: SyntheticAccount; changeAccount: (account: SyntheticAccount) => void
  connected: boolean; connect: (key: string) => void; client: MessagingClient | null
  inbox?: Inbox; error?: string; peer: string | null; pick: (peer: string | null) => void
  close: () => void; refresh: () => void; revision: number
}

export default function MessageDrawer(props: DrawerProps) {
  const { simulated, account, changeAccount, connected, connect, client, inbox, error, peer, pick, close, refresh, revision } = props
  const title = useId()
  const drawer = useRef<HTMLDialogElement>(null)
  const [advanceError, setAdvanceError] = useState(false)
  useEffect(() => {
    const dialog = drawer.current
    const trigger = document.activeElement as HTMLElement | null
    dialog?.showModal()
    return () => { dialog?.close(); trigger?.focus() }
  }, [])

  const conversation = inbox?.peers.find((member) => member.login === peer)
  return <dialog ref={drawer} className="messages-drawer" aria-labelledby={title} onCancel={(event) => { event.preventDefault(); close() }}>
    <header className="messages-heading row">
      <h2 id={title}>Messages</h2>
      <button className="btn btn-ghost btn-icon messages-close" type="button" aria-label="Close messages" onClick={close}>
        <Icon name="x" />
      </button>
    </header>
    {simulated ? <div className="messages-test small">
      <strong>Simulated preview</strong> · Use made-up text only. Stored in this browser.
      <div className="row messages-test-controls">
        <label>Try as <select className="select select-compact" value={account} onChange={(event) => {
          const next = syntheticAccounts.find((login) => login === event.target.value)
          if (next) changeAccount(next)
        }}>{syntheticAccounts.map((login) => <option key={login} value={login}>{login}</option>)}</select></label>
        <button type="button" className="btn btn-ghost" onClick={() => {
          try { advanceSimulation(); setAdvanceError(false) } catch { setAdvanceError(true) }
        }}>Advance 7 days</button>
      </div>
      {advanceError && <p role="alert">Could not advance the preview clock.</p>}
    </div> : <div className="messages-test small">
      <strong>Isolated test backend</strong> · Synthetic accounts and messages only.
      {connected && <div className="row messages-test-controls">
        <span>{inbox ? `Testing as ${inbox.login}` : 'Checking test key…'}</span>
        <button className="btn btn-ghost" type="button" onClick={() => connect('')}>Disconnect</button>
      </div>}
    </div>}
    {!client ? <Connect connect={connect} /> : error ? <div className="messages-empty" role="alert">
      <p>{error}</p><button className="btn" type="button" onClick={refresh}>Try again</button>
    </div> : !inbox ? <p className="messages-empty" role="status">Checking messages…</p> : conversation ?
      <Thread key={`${inbox.login}:${conversation.login}`} client={client} login={inbox.login} peer={conversation.login}
        back={() => pick(null)} refreshInbox={refresh} revision={simulated ? revision : 0} /> :
      <section className="messages-list" aria-label="Conversations">
        {peer && <p className="small muted">This conversation is not available.</p>}
        <h3>Conversations</h3>
        <p className="muted small">{inbox.peers.length ? 'Choose a member to start or continue a conversation.' : 'No other members can receive messages yet.'}</p>
        {inbox.peers.map((member) => <button key={member.login} className="btn messages-peer" type="button"
          onClick={() => pick(member.login)}>
          <span className="messages-initial" aria-hidden="true">{member.login[0]?.toUpperCase()}</span>
          <span>{member.login}</span>
          {member.unread > 0 && <span className="messages-peer-unread">{member.unread} unread</span>}
        </button>)}
      </section>}
    <footer className="small muted messages-footer">
      <strong>Messages expire after 7 days.</strong>
      <span>{simulated ? 'This demo is not private.' : 'Only participants can read messages in the app. Infrastructure administrators can access stored messages; they are not end-to-end encrypted.'}</span>
    </footer>
  </dialog>
}

function Connect({ connect }: { connect: (key: string) => void }) {
  const [key, setKey] = useState('')
  return <form className="messages-list" onSubmit={(event) => { event.preventDefault(); connect(key.trim()); setKey('') }}>
    <label className="messages-key">Synthetic test key
      <input className="input" type="password" autoComplete="off" maxLength={73} value={key} onChange={(event) => setKey(event.target.value)} />
    </label>
    <p className="small muted">Never enter a GitHub token or password. The test key is kept only in memory.</p>
    <button className="btn btn-primary" type="submit" disabled={!/^wdm_test_[0-9a-f]{64}$/.test(key.trim())}>Connect</button>
  </form>
}

type Delivery = { input: SendMessage; optimistic: Message; failed: boolean }

function Thread({ client, login, peer, back, refreshInbox, revision }: {
  client: MessagingClient; login: string; peer: string; back: () => void; refreshInbox: () => void; revision: number
}) {
  const { dateTime } = useI18n()
  const [messages, setMessages] = useState<Message[]>()
  const [unavailable, setUnavailable] = useState(false)
  const [draft, setDraft] = useState('')
  const [reply, setReply] = useState<string | null>(null)
  const [delivery, setDelivery] = useState<Delivery | null>(null)
  const [retry, refresh] = useReducer((count: number) => count + 1, 0)
  const [clock, tick] = useReducer((count: number) => count + 1, 0)
  const list = useRef<HTMLDivElement>(null)
  const compose = useRef<HTMLTextAreaElement>(null)

  useMessagePoll(async (signal) => {
    try {
      const result = await client.thread(peer, signal)
      if (signal.aborted) return
      setMessages(result)
      setUnavailable(false)
      const unread = result.filter((message) => message.unread).map((message) => message.id)
      if (unread.length) {
        await client.markRead(peer, unread, signal)
        if (signal.aborted) return
        refreshInbox()
      }
    } catch {
      if (!signal.aborted) { setUnavailable(true); setMessages(undefined) }
    }
  }, 15_000, true, revision + retry)

  const now = client.now()
  const active = messages?.filter((message) => message.expiresAt > now) ?? []
  const nextExpiry = active.reduce((first, message) => Math.min(first, message.expiresAt), Infinity)
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return
    const timer = setTimeout(tick, Math.max(0, nextExpiry - client.now()))
    return () => clearTimeout(timer)
  }, [client, clock, nextExpiry])
  const shown = !unavailable && delivery && !active.some((message) => message.id === delivery.optimistic.id)
    ? [...active, delivery.optimistic] : active
  const latest = shown.at(-1)?.id
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }, [latest])

  async function send(attempt: Delivery) {
    setDelivery({ ...attempt, failed: false })
    try {
      const saved = await client.send(attempt.input)
      setMessages((current) => [...(current ?? []).filter((message) => message.id !== saved.id), saved])
      setDelivery(null)
      refresh()
    } catch {
      setDelivery({ ...attempt, failed: true })
    }
  }

  const replyTo = active.find((message) => message.id === reply)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = draft.trim()
    if (delivery || unavailable || !messages || !body) return
    const input = newSend(peer, body, replyTo?.id ?? null)
    setDraft('')
    setReply(null)
    void send({ input, failed: false, optimistic: { id: input.id, sender: login, recipient: peer, body,
      sentAt: now, expiresAt: now + 7 * 86_400_000, replyTo: input.replyTo } })
  }

  return <section className="messages-thread" aria-label={`Conversation with ${peer}`}>
    <div className="row messages-thread-heading">
      <button type="button" className="btn btn-ghost" onClick={back}>← Conversations</button>
      <h3>{peer}</h3>
    </div>
    <div className="messages-history" ref={list} role="log" aria-label={`Messages with ${peer}`}>
      {unavailable ? <div className="messages-empty" role="alert"><p>Could not load this conversation.</p>
        <button type="button" className="btn" onClick={refresh}>Try again</button></div> :
        !messages ? <p className="messages-empty" role="status">Loading conversation…</p> :
          !shown.length ? <p className="messages-empty">No recent messages. Send a quick note to {peer}.</p> :
            shown.map((message) => {
              const parent = active.find((candidate) => candidate.id === message.replyTo)
              const optimistic = delivery?.optimistic.id === message.id && !active.some(({ id }) => id === message.id)
              return <article className="messages-bubble" data-own={message.sender === login || undefined} key={message.id}>
                {parent && <blockquote>{parent.sender}: {parent.body}</blockquote>}
                <p>{message.body}</p>
                <div className="row muted small messages-bubble-meta">
                  <time dateTime={new Date(message.sentAt).toISOString()}>{dateTime(message.sentAt)}</time>
                  {optimistic ? <span role="status">{delivery.failed ? 'Not sent' : 'Sending…'}</span> :
                    <button className="btn btn-ghost" type="button" onClick={() => {
                      setReply(message.id); compose.current?.focus()
                    }}>Reply</button>}
                </div>
              </article>
            })}
    </div>
    {delivery?.failed && <div className="messages-send-error" role="alert">
      <span>Could not confirm delivery.</span>
      <button type="button" className="btn" disabled={unavailable} onClick={() => void send(delivery)}>Retry</button>
      <button type="button" className="btn btn-ghost" onClick={() => setDelivery(null)}>Dismiss</button>
    </div>}
    <form className="messages-compose" onSubmit={submit}>
      {replyTo && <div className="row messages-reply"><span>Replying to {replyTo.sender}: {replyTo.body}</span>
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Cancel reply" onClick={() => setReply(null)}><Icon name="x" size={15} /></button>
      </div>}
      <label className="visually-hidden" htmlFor="messages-draft">Message to {peer}</label>
      <textarea id="messages-draft" className="input" ref={compose} rows={2} maxLength={500} placeholder="Write a short message…"
        value={draft} onChange={(event) => setDraft(event.target.value)} />
      <div className="row messages-compose-actions">
        <span className="small muted">{draft.length}/500</span>
        <button className="btn btn-primary" type="submit" disabled={!draft.trim() || Boolean(delivery) || unavailable || !messages}>Send</button>
      </div>
    </form>
  </section>
}
