import assert from 'node:assert/strict'

const pages = new URL('https://arne753.github.io/workaddict-study/')
const [workerArg, ...extra] = process.argv.slice(2)
const outside = 'https://other.example'

const request = (url, init) =>
  fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15_000) })

async function verify() {
  assert.equal(extra.length, 0, 'Usage: node scripts/verify-study-deployment.mjs [WORKER_HTTPS_ORIGIN]')
  const worker = workerArg ? new URL(workerArg) : null
  if (worker) {
    assert.ok(worker.protocol === 'https:' && worker.href === `${worker.origin}/`, 'Expected an HTTPS Worker origin with no path, query, credentials, or fragment')
  }

  const home = await request(pages)
  assert.equal(home.status, 200, 'Pages response')
  const html = await home.text()
  const [, csp] = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/i.exec(html) ?? []
  assert.ok(csp, 'Expected a Pages Content Security Policy')
  const directives = new Map(csp.split(';').map((directive) => {
    const [name, ...values] = directive.trim().split(/\s+/)
    return [name, values]
  }))
  assert.deepEqual(directives.get('script-src'), ["'self'"])
  assert.deepEqual(directives.get('object-src'), ["'none'"])
  assert.deepEqual(directives.get('connect-src'), [
    'https://api.github.com',
    ...(worker ? [worker.origin] : []),
    'https://*.clockify.me',
  ])
  assert.ok(/<meta name="referrer" content="no-referrer"/i.test(html), 'Missing no-referrer policy')
  console.log('PASS: Pages HTTP 200, CSP and callback referrer policy')

  if (!worker) return
  const endpoint = new URL('/token', worker)
  const preflight = (origin) => request(endpoint, {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type',
    },
  })
  const allowed = await preflight(pages.origin)
  assert.equal(allowed.status, 204, 'Allowed preflight')
  assert.equal(allowed.headers.get('Access-Control-Allow-Origin'), pages.origin)
  assert.equal(allowed.headers.get('Access-Control-Allow-Credentials'), null)
  assert.match(allowed.headers.get('Access-Control-Allow-Methods') ?? '', /\bPOST\b/i)
  assert.match(allowed.headers.get('Access-Control-Allow-Headers') ?? '', /\bcontent-type\b/i)
  assert.match(allowed.headers.get('Vary') ?? '', /\bOrigin\b/i)
  const denied = await preflight(outside)
  assert.equal(denied.status, 403, 'Foreign preflight')
  assert.equal(denied.headers.get('Access-Control-Allow-Origin'), null)

  const post = (body, origin = pages.origin) => request(endpoint, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const foreign = await post({}, outside)
  assert.equal(foreign.status, 403, 'Foreign POST')
  assert.equal(foreign.headers.get('Access-Control-Allow-Origin'), null)
  const incomplete = await post({ redirect_uri: pages.href })
  assert.equal(incomplete.status, 400, 'Callback without code')
  const notARealCode = { code: 'not-an-oauth-code', code_verifier: 'synthetic-only-not-a-real-verifier_1234567890' }
  for (const redirect of [new URL('/different-page/', pages).href, pages.href.slice(0, -1)]) {
    const rejected = await post({ ...notARealCode, redirect_uri: redirect })
    assert.equal(rejected.status, 400, 'Non-exact Pages callback')
    assert.equal(rejected.headers.get('Access-Control-Allow-Origin'), pages.origin)
    assert.equal(rejected.headers.get('Cache-Control'), 'no-store')
    assert.ok((await rejected.json())?.error === 'invalid_request', 'Worker did not reject the callback')
  }
  console.log('PASS: deployed Worker CORS, invalid callback and no-store checks')

  const providerCheck = await post({ ...notARealCode, code: '00000000000000000000', redirect_uri: pages.href })
  let result
  try {
    result = (await providerCheck.json())?.error
  } catch {
    throw new Error(`Worker exchange did not return JSON (HTTP ${providerCheck.status})`)
  }
  const known = new Set([
    'bad_code_challenge_verifier', 'bad_verification_code', 'github_exchange_rejected',
    'github_http_error', 'github_invalid_response', 'github_transport_error',
    'github_unavailable', 'github_unexpected_redirect', 'incorrect_client_credentials',
    'invalid_request', 'not_configured', 'redirect_uri_mismatch',
  ])
  if (providerCheck.status !== 400 || result !== 'bad_verification_code') {
    throw new Error(`Expected GitHub to reject the inert code (HTTP ${providerCheck.status}, ${known.has(result) ? result : 'unknown response'})`)
  }
  assert.equal(providerCheck.headers.get('Cache-Control'), 'no-store')
  assert.equal(providerCheck.headers.get('Access-Control-Allow-Origin'), pages.origin)
  console.log('PASS: Worker reached GitHub, which rejected the inert code; no user authorization tested')
}

await verify().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
