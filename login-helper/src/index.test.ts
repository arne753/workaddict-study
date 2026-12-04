// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker, { type Env } from './index'

const env: Env = {
  CLIENT_ID: 'Iv23-test-client',
  CLIENT_SECRET: 'super-secret-value',
  ALLOWED_ORIGINS: 'https://workaddict.me, http://localhost:5173',
  ALLOWED_REDIRECT_URIS: 'https://workaddict.me/, http://localhost:5173/',
}

const APP = 'https://workaddict.me'
const CODE = 'code-1234567890'
const VERIFIER = 'verifier-abcdefghijklmnopqrstuvwxyz0123456789'
const TOKEN = 'ghu_secretToken123'

function post(body: unknown, origin: string | null = APP, path = '/token'): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (origin) headers.Origin = origin
  return new Request(`https://workaddict-login.b-lehner1.workers.dev${path}`, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const valid = { code: CODE, code_verifier: VERIFIER, redirect_uri: `${APP}/` }

let fetchMock: ReturnType<typeof vi.fn>
let logs: unknown[][]

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  logs = []
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args)
    })
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function githubAnswers(body: unknown, status = 200) {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
}

describe('login helper', () => {
  it('exchanges a valid code and returns only the token fields', async () => {
    githubAnswers({
      access_token: TOKEN,
      token_type: 'bearer',
      scope: '',
      refresh_token: 'ghr_should_not_leak',
    })
    const res = await worker.fetch(post(valid), env)
    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(APP)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(await res.json()).toEqual({ access_token: TOKEN, token_type: 'bearer', scope: '' })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://github.com/login/oauth/access_token')
    expect(init.redirect).toBe('manual')
    expect((init.headers as Record<string, string>).Accept).toBe('application/json')
    expect(JSON.parse(init.body as string)).toEqual({
      client_id: env.CLIENT_ID,
      client_secret: env.CLIENT_SECRET,
      code: CODE,
      code_verifier: VERIFIER,
      redirect_uri: `${APP}/`,
    })
  })

  it('passes on only GitHub’s error code', async () => {
    githubAnswers({
      error: 'bad_verification_code',
      error_description: 'The code passed is incorrect or expired.',
      error_uri: 'https://docs.github.com',
    })
    const res = await worker.fetch(post(valid), env)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'bad_verification_code' })
  })

  it('answers 502 when GitHub cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('network'))
    const res = await worker.fetch(post(valid), env)
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'github_transport_error' })
  })

  it('distinguishes upstream HTTP, unexpected redirects and invalid JSON safely', async () => {
    fetchMock.mockResolvedValueOnce(new Response(TOKEN, {
      status: 403, headers: { 'Content-Type': 'text/html' },
    }))
    fetchMock.mockResolvedValueOnce(new Response(null, {
      status: 302, headers: { Location: `https://example.test/?secret=${TOKEN}` },
    }))
    fetchMock.mockResolvedValueOnce(new Response(TOKEN))
    for (const error of ['github_http_error', 'github_unexpected_redirect', 'github_invalid_response']) {
      const res = await worker.fetch(post(valid), env)
      expect(res.status).toBe(502)
      expect(await res.json()).toEqual({ error })
    }
    expect(JSON.stringify(logs)).not.toContain(TOKEN)
  })

  it('retains a known GitHub error on non-success HTTP and drops unrecognized values', async () => {
    githubAnswers({ error: 'bad_verification_code', error_description: TOKEN }, 422)
    expect(await (await worker.fetch(post(valid), env)).json()).toEqual({ error: 'bad_verification_code' })
    githubAnswers({ error: 'unrecognized_sensitive_value' }, 401)
    expect(await (await worker.fetch(post(valid), env)).json()).toEqual({ error: 'github_exchange_rejected' })
    expect(JSON.stringify(logs)).not.toMatch(/unrecognized_sensitive_value|ghu_secret/)
  })

  it('does not contact GitHub if the redirect allowlist or secret is missing', async () => {
    const wrongRedirect = await worker.fetch(post(valid), { ...env, ALLOWED_REDIRECT_URIS: '' })
    const noSecret = await worker.fetch(post(valid), { ...env, CLIENT_SECRET: '' })
    expect(wrongRedirect.status).toBe(400)
    expect(noSecret.status).toBe(503)
    expect(noSecret.headers.get('Cache-Control')).toBe('no-store')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a foreign origin without calling GitHub', async () => {
    const res = await worker.fetch(
      post({ ...valid, redirect_uri: 'https://evil.example/' }, 'https://evil.example'),
      env,
    )
    expect(res.status).toBe(403)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a request without an origin', async () => {
    const res = await worker.fetch(post(valid, null), env)
    expect(res.status).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a redirect_uri of another origin', async () => {
    for (const redirect_uri of ['https://evil.example/', 'http://localhost:5173/', 'not a url']) {
      const res = await worker.fetch(post({ ...valid, redirect_uri }), env)
      expect(res.status).toBe(400)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses missing fields and malformed bodies', async () => {
    for (const body of [
      { code: CODE },
      'not json',
      '[1]',
      'null',
      { ...valid, code: 'x'.repeat(5000) },
    ]) {
      const res = await worker.fetch(post(body), env)
      expect(res.status).toBe(400)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('can require one exact callback path on the allowed Pages origin', async () => {
    const origin = 'https://arne753.github.io'
    const callback = `${origin}/workaddict-study/`
    const studyEnv = { ...env, ALLOWED_ORIGINS: origin, ALLOWED_REDIRECT_URIS: callback }
    const rejected = await worker.fetch(post({ ...valid, redirect_uri: `${origin}/other/` }, origin), studyEnv)
    expect(rejected.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
    githubAnswers({ access_token: TOKEN, token_type: 'bearer' })
    expect((await worker.fetch(post({ ...valid, redirect_uri: callback }, origin), studyEnv)).status).toBe(200)
  })

  it('answers the CORS preflight only for allowed origins', async () => {
    const ok = await worker.fetch(
      new Request('https://workaddict-login.b-lehner1.workers.dev/token', {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost:5173' },
      }),
      env,
    )
    expect(ok.status).toBe(204)
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173')
    expect(ok.headers.get('Access-Control-Allow-Methods')).toContain('POST')

    const bad = await worker.fetch(
      new Request('https://workaddict-login.b-lehner1.workers.dev/token', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      }),
      env,
    )
    expect(bad.status).toBe(403)
  })

  it('answers 404 for other paths and 405 for other methods', async () => {
    const root = await worker.fetch(new Request('https://workaddict-login.b-lehner1.workers.dev/'), env)
    expect(root.status).toBe(404)
    const other = await worker.fetch(post(valid, APP, '/refresh'), env)
    expect(other.status).toBe(404)
    const get = await worker.fetch(
      new Request('https://workaddict-login.b-lehner1.workers.dev/token', { headers: { Origin: APP } }),
      env,
    )
    expect(get.status).toBe(405)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('never logs the body, code, verifier, secret or token', async () => {
    githubAnswers({ access_token: TOKEN, token_type: 'bearer', scope: '' })
    await worker.fetch(post(valid), env)
    githubAnswers({ error: 'bad_verification_code' })
    await worker.fetch(post(valid), env)
    await worker.fetch(post(valid, 'https://evil.example'), env)

    expect(logs.length).toBe(3)
    const text = JSON.stringify(logs)
    for (const secret of [CODE, VERIFIER, TOKEN, env.CLIENT_SECRET, 'redirect_uri']) {
      expect(text).not.toContain(secret)
    }
    expect(logs[0]).toEqual([JSON.stringify({
      status: 200, origin: APP, githubStatus: 200, githubFormat: 'json', result: 'token_issued',
    })])
  })
})
