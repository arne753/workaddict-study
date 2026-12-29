// Operator-only after approval. No server, second App, persisted profile or token output.
// The --mock run intercepts every request and never contacts the network.
import { chromium } from 'playwright'
import { build } from 'esbuild'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'

const pages = 'https://arne753.github.io/workaddict-study/'
const helper = 'https://workaddict-study-login.arne753.workers.dev'
const service = 'https://workaddict-study-data.arne753.workers.dev'
const mode = process.argv[2]
const mock = mode === '--mock'

async function exercise(slot, scenario) {
  const client = mock ? 'synthetic' : process.env.VITE_GITHUB_APP_CLIENT_ID
  const slug = mock ? 'synthetic' : process.env.VITE_GITHUB_APP_SLUG
  assert.ok(['owner', 'member'].includes(slot) && client && slug)
  assert.ok(/^[A-Za-z0-9_-]+$/.test(client) && /^[a-z0-9-]+$/.test(slug))
  const nonce = randomBytes(18).toString('base64')
  const built = await build({
    stdin: {
      contents: `
      import {prepareGitHubSignIn,takeGitHubCallback,consumeGitHubCallback,completeGitHubSignIn} from './src/features/auth/githubSignIn'
      const button=document.querySelector('button')
      function finish(ok) {
        document.body.textContent=ok?'Identity confirmed':'Check failed'
        document.body.dataset.result=ok?'passed':'failed'
      }
      async function run(){
        if(!takeGitHubCallback()){
          button.onclick=async()=>{
            button.disabled=true
            try {location.assign(await prepareGitHubSignIn({from:'start'}))}
            catch {finish(false)}
          }
          return
        }
        button.remove()
        const result=await completeGitHubSignIn(consumeGitHubCallback(),{go:()=>{throw Error()}})
        if(result.kind!=='token'||!/^ghu_[a-zA-Z0-9_]{20,250}$/.test(result.token)) return finish(false)
        const response=await fetch('${service}/api/acceptance',{
          method:'POST',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
          headers:{Authorization:'Bearer '+result.token,'Content-Type':'application/json'},
          body:JSON.stringify({slot:'${slot}'})
        })
        finish(response.status===200 && (await response.json()).slot==='${slot}')
      }
      run().catch(()=>finish(false))
    `,
      resolveDir: process.cwd(),
    },
    platform: 'browser',
    bundle: true,
    format: 'iife',
    write: false,
    logLevel: 'silent',
    define: {
      'import.meta.env': JSON.stringify({
        VITE_GITHUB_APP_CLIENT_ID: client,
        VITE_GITHUB_APP_SLUG: slug,
        VITE_LOGIN_HELPER_URL: helper,
      }),
    },
  })
  const browser = await chromium.launch({ headless: mock })
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    const page = await context.newPage()
    // Page routes alone do not catch subsequent hops of an HTTP 302.
    // Intercept the Pages host at the browser network layer before navigation.
    // In real use no GitHub, helper or data-service request is intercepted.
    const session = await context.newCDPSession(page)
    let challenge,
      callbacks = 0,
      exchanges = 0,
      probes = 0
    await session.send('Fetch.enable', {
      patterns: [
        { urlPattern: mock ? '*' : 'https://arne753.github.io/*', requestStage: 'Request' },
      ],
    })
    session.on('Fetch.requestPaused', (event) => {
      const { requestId, request: req } = event
      const abort = () =>
        session.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
      const fulfill = ({
        headers = {},
        status = 200,
        contentType = 'application/json',
        body,
        json,
      }) =>
        session.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: status,
          responseHeaders: Object.entries({ 'Content-Type': contentType, ...headers }).map(
            ([name, value]) => ({ name, value }),
          ),
          body: Buffer.from(body ?? JSON.stringify(json ?? {})).toString('base64'),
        })
      async function respond() {
        const url = new URL(req.url)
        if (mock && url.origin !== new URL(pages).origin) {
          const token = 'ghu_' + 'a'.repeat(30)
          if (url.origin + url.pathname === 'https://github.com/login/oauth/authorize') {
            const q = url.searchParams
            if (
              q.get('client_id') !== client ||
              q.get('redirect_uri') !== pages ||
              q.get('code_challenge_method') !== 'S256'
            )
              return abort()
            challenge = q.get('code_challenge')
            const state = scenario === 'state' ? 'invalid' : q.get('state')
            const callback = pages + '?code=mock&state=' + encodeURIComponent(state)
            return fulfill({ status: 302, headers: { Location: callback }, body: '' })
          }
          const headers = {
            'Access-Control-Allow-Origin': new URL(pages).origin,
            'Access-Control-Allow-Headers': 'Content-Type, Authorization',
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
          }
          if (req.method === 'OPTIONS') return fulfill({ headers, status: 204, body: '' })
          if (req.method !== 'POST') return abort()
          const body = JSON.parse(req.postData)
          if (url.href === helper + '/token') {
            const { createHash } = await import('node:crypto')
            if (
              body.code !== 'mock' ||
              body.redirect_uri !== pages ||
              createHash('sha256').update(body.code_verifier).digest('base64url') !== challenge
            )
              return abort()
            exchanges++
            return fulfill({ headers, json: { access_token: token } })
          }
          if (
            url.href === service + '/api/acceptance' &&
            body.slot === slot &&
            (req.headers.Authorization ?? req.headers.authorization) === 'Bearer ' + token
          ) {
            probes++
            return fulfill({
              headers,
              status: scenario === 'denied' ? 403 : 200,
              json: { slot },
            })
          }
          return abort()
        }
        if (
          event.resourceType !== 'Document' ||
          req.method !== 'GET' ||
          url.origin + url.pathname !== pages
        )
          return abort()
        if (url.search) callbacks++
        return fulfill({
          contentType: 'text/html',
          headers: {
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
            'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; connect-src ${helper}/token ${service}/api/acceptance; frame-ancestors 'none'; base-uri 'none'`,
          },
          body: `<!doctype html><title>Study sign-in check</title><p>Workaddict Study ${slot} identity check</p><button>Sign in with GitHub</button><script nonce="${nonce}">${built.outputFiles[0].text}</script>`,
        })
      }
      void respond()
        .catch(abort)
        .catch(() => {})
    })
    await page.goto(pages)
    if (mock) await page.getByRole('button').click()
    await page.waitForURL((u) => u.origin + u.pathname === pages && u.hash === '#/github', {
      timeout: mock ? 15000 : 900000,
    })
    const status = await page
      .locator('body[data-result]')
      .getAttribute('data-result', { timeout: 30000 })
    assert.equal(callbacks, 1)
    if (mock) {
      assert.equal(exchanges, scenario === 'state' ? 0 : 1)
      assert.equal(probes, exchanges)
    }
    assert.equal(status, scenario ? 'failed' : 'passed')
  } finally {
    await browser.close()
  }
}
try {
  if (mock) {
    await exercise('owner')
    await exercise('member')
    await exercise('member', 'state')
    await exercise('member', 'denied')
    console.log('Offline sign-in simulations passed.')
  } else {
    assert.equal(process.argv[3], '--approved-preflight')
    await exercise(mode)
    console.log('Identity confirmed. Verify the corresponding gate record privately.')
  }
} catch {
  console.error('Sign-in check incomplete. Keep the existing application active.')
  process.exitCode = 1
}
