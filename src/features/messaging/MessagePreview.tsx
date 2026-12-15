import { lazy, Suspense, useCallback, useEffect, useMemo, useReducer, useState, type ReactNode } from 'react'
import { Icon } from '../../components/Icon'
import { TipButton } from '../../components/InfoTip'
import { useMembers } from '../data/hooks'
import { backendClient, isMessageAccessError, MessageError, messagingOrigin, messagingPreviewMode, type Inbox, type MessagingClient, type SyntheticAccount,
  simulatedClient, subscribeToSimulation } from './client'
import { useMessagePoll } from './polling'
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
  const current = snapshot?.client === client ? snapshot : undefined
  const inbox = current?.inbox
  const verifiedCounts = !current?.error
  const dashboardRoster = Boolean(liveClient) || inbox?.dashboardRoster === 'study-demo'
  const denied = liveClient ? 'Messaging access is unavailable in this workspace.'
    : 'Test access is no longer available. Disconnect and try another key.'
  const close = useCallback(() => setTarget(null), [])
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
    if (client) setSnapshot((previous) => previous?.client === client
      ? { client, accessDenied: true, error: denied } : previous)
  }
  useMessagePoll(async (signal) => {
    if (!client) return
    try {
      const result = await client.inbox(signal)
      if (!signal.aborted) setSnapshot({ client, inbox: result })
    } catch (error) {
      if (!signal.aborted) {
        const accessDenied = isMessageAccessError(error)
        setSnapshot((previous) => ({ client, accessDenied,
          inbox: !accessDenied && previous?.client === client ? previous.inbox : undefined,
          error: accessDenied ? denied : 'Messages are temporarily unavailable.',
        }))
      }
      return error instanceof MessageError && error.status === 429 ? error.retryAfterMs : undefined
    }
  }, target ? 40_000 : 90_000, Boolean(client) && !current?.accessDenied, revision)

  const unread = verifiedCounts ? inbox?.peers.reduce((count, peer) => count + peer.unread, 0) ?? 0 : 0
  const label = unread ? `Messages, ${unread} unread` : 'Messages'
  return <>
    {children({
      header: <TipButton className="btn btn-icon messages-button" tip={label}
        aria-haspopup="dialog" aria-expanded={Boolean(target)} onClick={() => setTarget({ peer: null })}>
        <Icon name="message" />
        {unread > 0 && <span className="messages-badge" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
      </TipButton>,
      member: (login, name) => {
        const peer = dashboardRoster ? inbox?.peers.find((member) => member.login === login.toLowerCase()) : undefined
        if (!peer) return null
        const count = verifiedCounts ? peer.unread : 0
        return <TipButton className="btn btn-ghost btn-icon messages-member" data-unread={count > 0 || undefined}
          tip={`Message ${name}${count ? `, ${count} unread` : ''}`}
          aria-haspopup="dialog" onClick={() => setTarget({ peer: peer.login })}>
          <Icon name="message" size={15} />
          {count > 0 && <span className="messages-member-count" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
        </TipButton>
      },
    })}
    {target && MessageDrawer && <Suspense fallback={<div className="visually-hidden" role="status">Opening messages…</div>}>
      <MessageDrawer live={Boolean(liveClient)} simulated={simulated} account={account} changeAccount={changeAccount}
        connected={Boolean(key)} connect={connect} client={client} inbox={inbox} error={current?.error} accessDenied={current?.accessDenied}
        peer={target.peer} pick={(peer) => setTarget({ peer })} close={close} refresh={refresh} revision={revision}
        scope={scope} members={dashboardRoster ? members ?? [] : []} denyAccess={denyAccess} />
    </Suspense>}
  </>
}
