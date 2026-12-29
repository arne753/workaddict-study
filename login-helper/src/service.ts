import { WorkerEntrypoint } from 'cloudflare:workers'
import type { Env } from './index'
import { identity } from './identity'
export { default } from './index'

// Private service binding only. The public fetch handler is unchanged.
export class StudyIdentity extends WorkerEntrypoint<Env> {
  verify(token: string) {
    return identity(token, this.env)
  }
}
