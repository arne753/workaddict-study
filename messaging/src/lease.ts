import { loginPattern, type Account, type Member } from '../../messaging-core'
import { MAX_MEMBERS, workspaceKey, type Workspace } from './github'

export const LEASE_MS = 60_000
const version = 'study-msg-v1'
const encoder = new TextEncoder()

type Lease = { audience: string; workspace: string; login: string; accounts: readonly Account[]; expiresAt: number }

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

function decode(text: string) {
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (character) => character.charCodeAt(0))
}

export async function signingKey(secret?: string) {
  if (!secret || !/^[0-9a-f]{64}$/.test(secret)) throw new Error('Missing messaging signing binding')
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

export async function issueLease(key: CryptoKey, lease: Lease) {
  const packet = `${version}.${encode(encoder.encode(JSON.stringify(lease)))}`
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(packet)))
  return `${packet}.${encode(signature)}`
}

export async function verifyLease(raw: string | null, key: CryptoKey, audience: string, workspaces: Workspace[], now: number): Promise<Member | null> {
  const match = raw?.match(/^Bearer (study-msg-v1\.([a-zA-Z0-9_-]{1,6500}))\.([a-zA-Z0-9_-]{43})$/)
  if (!match) return null
  try {
    if (!await crypto.subtle.verify('HMAC', key, decode(match[3]!), encoder.encode(match[1]!))) return null
    const lease = JSON.parse(new TextDecoder().decode(decode(match[2]!))) as Partial<Lease> | null
    if (!lease || lease.audience !== audience || typeof lease.expiresAt !== 'number' || !Number.isSafeInteger(lease.expiresAt) ||
        lease.expiresAt <= now || lease.expiresAt > now + LEASE_MS ||
        !workspaces.some((workspace) => workspaceKey(workspace) === lease.workspace) ||
        !Array.isArray(lease.accounts) || lease.accounts.length > MAX_MEMBERS ||
        lease.accounts.some((account) => !account || typeof account.id !== 'string' || !/^\d{1,16}$/.test(account.id) ||
          typeof account.login !== 'string' || !loginPattern.test(account.login)) ||
        !lease.accounts.some(({ id }) => id === lease.login)) return null
    return lease as Lease
  } catch {
    return null
  }
}
