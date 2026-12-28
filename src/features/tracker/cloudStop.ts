import { timerOrigin } from '../../config/timer'
import { MESSAGING_APP_ORIGIN } from '../../config/messaging'
import { StorageError } from '../../storage/errors'
import { tokenKind, type Session } from '../auth/session'
import type { StopRequest } from './stopRequest'

// No background timer service. Only an outstanding stop can schedule receipt checks.
export async function cloudStop(session: Session, actor: string, stop: StopRequest, accepted: () => Promise<void>) {
  const origin = timerOrigin(import.meta.env.MODE, import.meta.env.VITE_TIMER_ORIGIN)
  if (!origin || window.location.origin !== MESSAGING_APP_ORIGIN || session.mode !== 'github' || tokenKind(session.token) !== 'app') return 'direct'
  const { repo, branch, token } = session
  const body = JSON.stringify({ workspace: { repo: repo.toLowerCase(), branch }, actor, stop })
  if (new TextEncoder().encode(body).length > 32768) return 'direct'
  let durable = stop.accepted === true
  for (const delay of [0, 1500, 3000, 6000, 12000, 24000]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay))
    try {
      const result = await fetch(origin + '/stop', {
        method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        cache: 'no-store', keepalive: true, signal: AbortSignal.timeout(20000),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body,
      })
      // Unconfigured workspace or a timer already changed. Reconcile with guarded GitHub reads.
      if (result.status === 409 || result.status === 412) return 'direct'
      if (result.status === 401) throw new StorageError('auth')
      if (result.status === 403) throw new StorageError('forbidden')
      const status = await result.text()
      if (result.status === 200) {
        if (status === 'saved' || status === 'changed') return status
        if (status === 'failed') return 'failed'
      }
      if (result.status !== 202 || status !== 'accepted') throw new StorageError('network')
      if (!durable) await accepted()
      durable = true
    } catch (error) {
      if (error instanceof StorageError && (error.kind === 'auth' || error.kind === 'forbidden')) throw error
      if (durable) return 'delayed'
      if (error instanceof StorageError) throw error
      throw new StorageError('network')
    }
  }
  return 'delayed'
}
