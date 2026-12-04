// Workaddict login helper: exchanges a GitHub authorization code for a user access token.
// GitHub's token endpoint requires the client secret and sends no CORS headers, so the static
// app cannot do this step itself. This Worker stores nothing and logs sanitized diagnostics.

export interface Env {
  /** Public client ID of the Workaddict GitHub App. */
  CLIENT_ID: string
  /** Client secret, set with `wrangler secret put CLIENT_SECRET`; never in the repository. */
  CLIENT_SECRET: string
  /** Comma-separated app origins. */
  ALLOWED_ORIGINS: string
  ALLOWED_REDIRECT_URIS: string
}

const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token'
const MAX_BODY = 4096
const GITHUB_ERRORS = new Set([
  'incorrect_client_credentials',
  'redirect_uri_mismatch',
  'bad_verification_code',
  'bad_code_challenge_verifier',
  'unverified_user_email',
  'access_denied',
])

interface ExchangeTrace {
  result?: string
  githubStatus?: number
  githubFormat?: 'json' | 'html' | 'other'
}

function allowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS ?? '').split(',')
    .map((o) => o.trim())
    .filter(Boolean)
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function json(body: unknown, status: number, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
  })
}

function isText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
}

async function exchange(request: Request, env: Env, origin: string, trace: ExchangeTrace): Promise<Response> {
  const cors = corsHeaders(origin)
  const reject = (error: string, status: number) => {
    trace.result = error
    return json({ error }, status, cors)
  }
  const raw = await request.text()
  if (raw.length > MAX_BODY) return reject('invalid_request', 400)
  let input: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) throw new Error('not an object')
    input = parsed as Record<string, unknown>
  } catch {
    return reject('invalid_request', 400)
  }
  const { code, code_verifier, redirect_uri } = input
  if (!isText(code, 256) || !isText(code_verifier, 128) || !isText(redirect_uri, 512)) {
    return reject('invalid_request', 400)
  }
  // The redirect URI must belong to the calling app, so a code can only be redeemed by the
  // origin GitHub sent it to.
  let redirectOrigin: string
  try {
    redirectOrigin = new URL(redirect_uri).origin
  } catch {
    return reject('invalid_request', 400)
  }
  if (redirectOrigin !== origin) return reject('invalid_request', 400)
  if (!env.ALLOWED_REDIRECT_URIS?.split(',').some((uri) => uri.trim() === redirect_uri)) {
    return reject('invalid_request', 400)
  }
  if (!env.CLIENT_ID?.trim() || !env.CLIENT_SECRET?.trim()) {
    return reject('not_configured', 503)
  }

  let upstream: Response
  try {
    upstream = await fetch(GITHUB_TOKEN_URL, {
      method: 'POST',
      redirect: 'manual',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: env.CLIENT_ID,
        // Trimmed: `wrangler secret put` from a pipe can keep a trailing newline.
        client_secret: env.CLIENT_SECRET.trim(),
        code,
        code_verifier,
        redirect_uri,
      }),
    })
  } catch {
    return reject('github_transport_error', 502)
  }

  trace.githubStatus = upstream.status
  const mediaType = upstream.headers.get('Content-Type')?.toLowerCase() ?? ''
  trace.githubFormat = mediaType.includes('json') ? 'json' : mediaType.includes('html') ? 'html' : 'other'
  if (upstream.status >= 300 && upstream.status < 400) return reject('github_unexpected_redirect', 502)
  let data: unknown
  try {
    data = await upstream.json()
  } catch {
    return reject(upstream.ok ? 'github_invalid_response' : 'github_http_error', 502)
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return reject(upstream.ok ? 'github_invalid_response' : 'github_http_error', 502)
  }
  const answer = data as Record<string, unknown>
  if (typeof answer.error === 'string') {
    return reject(GITHUB_ERRORS.has(answer.error) ? answer.error : 'github_exchange_rejected', 400)
  }
  if (!upstream.ok) return reject('github_http_error', 502)
  if (typeof answer.access_token !== 'string' || !answer.access_token) {
    return reject('github_invalid_response', 502)
  }
  trace.result = 'token_issued'
  return json(
    {
      access_token: answer.access_token,
      token_type: typeof answer.token_type === 'string' ? answer.token_type : 'bearer',
      scope: typeof answer.scope === 'string' ? answer.scope : '',
    },
    200,
    cors,
  )
}

async function handle(request: Request, env: Env, trace: ExchangeTrace): Promise<Response> {
  const url = new URL(request.url)
  if (url.pathname !== '/token') return json({ error: 'not_found' }, 404)
  const origin = request.headers.get('Origin')
  const allowed = origin !== null && allowedOrigins(env).includes(origin)
  if (request.method === 'OPTIONS') {
    return allowed && origin
      ? new Response(null, { status: 204, headers: corsHeaders(origin) })
      : json({ error: 'forbidden' }, 403)
  }
  if (request.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405, { Allow: 'POST, OPTIONS' })
  }
  if (!allowed || !origin) return json({ error: 'forbidden' }, 403)
  return exchange(request, env, origin, trace)
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const trace: ExchangeTrace = {}
    const response = await handle(request, env, trace)
    // The only log line: never the body, code, verifier, token or GitHub's answer.
    console.log(
      JSON.stringify({
        status: response.status,
        origin: response.headers.get('Access-Control-Allow-Origin') ?? '-',
        ...trace,
      }),
    )
    return response
  },
}
