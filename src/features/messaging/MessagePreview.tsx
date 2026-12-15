import { lazy, Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../../components/Icon'
import { TipButton } from '../../components/InfoTip'
import { useMembers } from '../data/hooks'
import { backendClient, isMessageAccessError, messagingOrigin, messagingPreviewMode, type Inbox, type MessagingClient, type SyntheticAccount,
  simulatedClient, subscribeToSimulation } from './client'
import { messagingPollMs, useMessagePoll } from './polling'
import './messages.css'

const MessageDrawer = messagingPreviewMode || messagingOrigin ? lazy(() => import('./MessageDrawer')) : null

export type MessageControls = { header: ReactNode; member: (login: string, name: string) => ReactNode }
export function MessagePreview({ simulated, liveClient, children }: {
  simulated: boolean; liveClient?: MessagingClient; children: (controls: MessageControls) => ReactNode
}) {
  const [account, setAccount] = useState<SyntheticAccount>('you')
  const [key, setKey] = useState('')
  const [target, setTarget] = useState<{ peer: string | null } | null>(null)
  const [revision, refresh] = useReducer((current: number) => current + 1, 0)
  const [scope, nextScope] = useReducer((current: number) => current + 1, 0)
  const { data: members } = useMembers()
  const client = useMemo(() => liveClient ?? (simulated ? simulatedClient(account) : key ? backendClient(key) : null),
    [account, key, simulated, liveClient])
  const [snapshot, setSnapshot] = useState<{ client: MessagingClient; inbox?: Inbox; error?: string; accessDenied?: boolean }>()
  const inboxRevision = useRef(0)
  const current = snapshot?.client === client ? snapshot : undefined
  const inbox = current?.inbox
  const dashboardRoster = Boolean(liveClient) || inbox?.dashboardRoster === 'study-demo'
  const denied = liveClient ? 'Messaging access is unavailable in this workspace.'
    : 'Test access is no longer available. Disconnect and try another key.'
  const close = useCallback(() => setTarget(null), [])
  function open(peer: string | null) {
    setTarget({ peer })
    refresh()
  }
  const changeAccount = (next: SyntheticAccount) => {
    setAccount(next)
    nextScope()
    setTarget({ peer: null })
    refresh()
  }
  const connect = (next: string) => {
    setKey(next)
    nextScope()
    setTarget({ peer: null })
    refresh()
  }
  useEffect(() => simulated ? subscribeToSimulation(refresh) : undefined, [simulated])
  function denyAccess() {
    if (!client) return
    inboxRevision.current++
    setSnapshot((previous) => previous?.client === client
      ? { client, accessDenied: true, error: denied } : previous)
  }
  function acknowledgeRead(peer: string, count: number) {
    inboxRevision.current++
    setSnapshot((previous) => {
      if (previous?.client !== client || !previous?.inbox) return previous
      const peers = previous.inbox.peers.map((member) => member.login === peer.toLowerCase()
        ? { ...member, unread: Math.max(0, member.unread - count) } : member)
      return { ...previous, inbox: { ...previous.inbox, peers } }
    })
    refresh()
  }
  useMessagePoll(async (signal) => {
    if (!client) return
    const observed = inboxRevision.current
    try {
      const result = await client.inbox(signal)
      if (!signal.aborted && observed === inboxRevision.current) setSnapshot({ client, inbox: result })
    } catch (error) {
      if (!signal.aborted) {
        const accessDenied = isMessageAccessError(error)
        setSnapshot((previous) => ({ client, accessDenied,
          inbox: !accessDenied && previous?.client === client ? previous.inbox : undefined,
          error: accessDenied ? denied : 'Messages are temporarily unavailable.',
        }))
      }
      throw error
    }
  }, target && !target.peer ? messagingPollMs.inbox : messagingPollMs.dashboard, Boolean(client) && !current?.accessDenied, revision, client)

  const unread = inbox?.peers.reduce((count, peer) => count + peer.unread, 0) ?? 0
  const label = unread ? `Messages, ${unread} unread` : 'Messages'
  return <>
    {children({
      header: <TipButton className="btn btn-icon messages-button" tip={label}
        aria-haspopup="dialog" aria-expanded={Boolean(target)} onClick={() => open(null)}>
        <Icon name="message" />
        {unread > 0 && <span className="messages-badge" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
      </TipButton>,
      member: (login, name) => {
        const peer = dashboardRoster ? inbox?.peers.find((member) => member.login === login.toLowerCase()) : undefined
        if (!peer) return null
        const count = peer.unread
        return <TipButton className="btn btn-ghost btn-icon messages-member" data-unread={count > 0 || undefined}
          tip={`Message ${name}${count ? `, ${count} unread` : ''}`}
          aria-haspopup="dialog" onClick={() => open(peer.login)}>
          <Icon name="message" size={15} />
          {count > 0 && <span className="messages-member-count" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
        </TipButton>
      },
    })}
    {target && MessageDrawer && <Suspense fallback={<div className="visually-hidden" role="status">Opening messages…</div>}>
      <MessageDrawer live={Boolean(liveClient)} simulated={simulated} account={account} changeAccount={changeAccount}
        connected={Boolean(key)} connect={connect} client={client} inbox={inbox} error={current?.error} accessDenied={current?.accessDenied}
        peer={target.peer} pick={open} close={close} refresh={refresh} revision={revision} acknowledgeRead={acknowledgeRead}
        scope={scope} members={dashboardRoster ? members ?? [] : []} denyAccess={denyAccess} />
    </Suspense>}
  </>
}
