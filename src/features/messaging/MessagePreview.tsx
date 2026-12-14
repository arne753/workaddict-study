import { lazy, Suspense, useCallback, useEffect, useMemo, useReducer, useState, type ReactNode } from 'react'
import { Icon } from '../../components/Icon'
import { backendClient, MessageError, messagingPreviewMode, type Inbox, type MessagingClient, type SyntheticAccount,
  simulatedClient, subscribeToSimulation } from './client'
import { useMessagePoll } from './polling'

const MessageDrawer = messagingPreviewMode ? lazy(() => import('./MessageDrawer')) : null

export type MessageControls = { header: ReactNode; member: (login: string) => ReactNode }

export function MessagePreview({ simulated, children }: {
  simulated: boolean; children: (controls: MessageControls) => ReactNode
}) {
  const [account, setAccount] = useState<SyntheticAccount>('you')
  const [key, setKey] = useState('')
  const [target, setTarget] = useState<{ peer: string | null } | null>(null)
  const [revision, refresh] = useReducer((current: number) => current + 1, 0)
  const client = useMemo(() => simulated ? simulatedClient(account) : key ? backendClient(key) : null, [account, key, simulated])
  const [snapshot, setSnapshot] = useState<{ client: MessagingClient; inbox?: Inbox; error?: string }>()
  const current = snapshot?.client === client ? snapshot : undefined
  const inbox = current?.inbox
  const close = useCallback(() => setTarget(null), [])
  const changeAccount = (next: SyntheticAccount) => {
    setAccount(next)
    setTarget({ peer: null })
    refresh()
  }
  const connect = (next: string) => {
    setKey(next)
    setTarget({ peer: null })
    refresh()
  }

  useEffect(() => simulated ? subscribeToSimulation(refresh) : undefined, [simulated])
  useMessagePoll(async (signal) => {
    if (!client) return
    try {
      const result = await client.inbox(signal)
      if (!signal.aborted) setSnapshot({ client, inbox: result })
    } catch (error) {
      if (!signal.aborted) setSnapshot({ client, error: error instanceof MessageError && error.status === 401
        ? 'This test key is invalid or has been revoked. Disconnect and try another key.'
        : 'Messages are unavailable. Try again.' })
    }
  }, target ? 40_000 : 90_000, Boolean(client), revision)

  const unread = inbox?.peers.reduce((count, peer) => count + peer.unread, 0) ?? 0
  const label = unread ? `Messages, ${unread} unread` : 'Messages'
  return <>
    {children({
      header: <button type="button" className="btn btn-icon messages-button" title={label} aria-label={label}
        aria-haspopup="dialog" aria-expanded={Boolean(target)} onClick={() => setTarget({ peer: null })}>
        <Icon name="message" />
        {unread > 0 && <span className="messages-badge" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
      </button>,
      member: (login) => inbox?.peers.some((peer) => peer.login === login) ?
        <button type="button" className="btn btn-ghost btn-icon messages-member" title={`Message ${login}`}
          aria-label={`Message ${login}`} aria-haspopup="dialog" onClick={() => setTarget({ peer: login })}>
          <Icon name="message" size={15} />
        </button> : null,
    })}
    {target && MessageDrawer && <Suspense fallback={<div className="visually-hidden" role="status">Opening messages…</div>}>
      <MessageDrawer simulated={simulated} account={account} changeAccount={changeAccount}
        connected={Boolean(key)} connect={connect} client={client} inbox={inbox} error={current?.error}
        peer={target.peer} pick={(peer) => setTarget({ peer })} close={close} refresh={refresh} revision={revision} />
    </Suspense>}
  </>
}
