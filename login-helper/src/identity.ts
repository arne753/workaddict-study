import type { Env } from './index'

// The helper owns the only App secret. Verify token ownership without
// installation or repository access, including after collaborators are removed.
export async function identity(token: string, env: Env, send = fetch): Promise<number | null> {
  if (!/^ghu_[a-zA-Z0-9_]{20,250}$/.test(token)) return null
  if (!env.CLIENT_ID || !env.CLIENT_SECRET) throw new Error('Identity check unavailable')
  const response = await send(
    'https://api.github.com/applications/' + encodeURIComponent(env.CLIENT_ID) + '/token',
    {
      method: 'POST',
      signal: AbortSignal.timeout(6000),
      // Workers rejects "error" before dispatch. Never follow a redirect with
      // the App credentials or user token. The status check below rejects 3xx.
      redirect: 'manual',
      headers: {
        Authorization: 'Basic ' + btoa(env.CLIENT_ID + ':' + env.CLIENT_SECRET.trim()),
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'Workaddict-Study',
      },
      body: JSON.stringify({ access_token: token }),
    },
  )
  if (response.status === 404) return null
  if (!response.ok) throw new Error('Identity check unavailable')
  const result = (await response.json()) as { app?: { client_id: string }; user?: { id: number } }
  const id = result.user?.id
  if (result.app?.client_id !== env.CLIENT_ID || !id || !Number.isSafeInteger(id) || id < 1)
    throw new Error('Identity check unavailable')
  return id
}
