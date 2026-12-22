import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'
import { preview } from 'vite'

const engine = process.env.STUDY_BROWSER === 'webkit' ? webkit : chromium
const directory = '/workaddict-study/'
const recovery = directory + 'app-recovery.html'
const extensionless = recovery.slice(0, -5)
let redirectRecovery = false
const recoveryHtml = await readFile('dist-preview/app-recovery.html', 'utf8')
const shell = await readFile('dist-preview/index.html', 'utf8')
const moduleEntry = /(<script data-entry-resource[^>]* src=")[^"]+/
const stylesheet = /(<link data-entry-resource[^>]* href=")[^"]+/
assert.match(shell, moduleEntry)
assert.match(shell, stylesheet)
const server = await preview({
  base: directory,
  plugins: [{
    name: 'synthetic-html-redirect',
    configurePreviewServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!redirectRecovery) return next()
        const url = new URL(request.url, 'http://localhost')
        if (url.pathname === recovery) {
          response.writeHead(308, { location: extensionless + url.search })
          return response.end()
        }
        if (url.pathname === extensionless) {
          response.writeHead(200, { 'content-type': 'text/html' })
          return response.end(recoveryHtml)
        }
        next()
      })
    },
  }],
  build: { outDir: 'dist-preview' },
  preview: { host: '127.0.0.1', port: 0 },
})
const origin = 'http://127.0.0.1:' + server.httpServer.address().port
let browser

async function scenario(name, run) {
  const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block' })
  const requests = []
  await context.route(url => url.origin !== origin, route => route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(12_000)
  page.on('request', request => {
    const url = new URL(request.url())
    assert.equal(url.origin, origin)
    if (request.isNavigationRequest()) requests.push(url.pathname + url.search)
  })
  try {
    await run(page, context, requests)
    console.log(`${engine.name()} · ${name} passed`)
  } finally {
    await context.close()
  }
}

async function serveShell(context, html, path = directory, options) {
  await context.route(url => url.pathname === path && url.origin === origin, route => {
    assert(route.request().isNavigationRequest())
    return route.fulfill({ contentType: 'text/html', body: html })
  }, options)
}

function expectRecovery(requests, first) {
  assert.equal(requests.length, 2)
  assert.equal(requests[0], first)
  const url = new URL(requests[1], origin)
  assert.equal(url.pathname, recovery)
  assert.match(url.search, /^\?retry=[a-z0-9]+$/)
}

async function expectDemo(page, hash = '#/dashboard') {
  await page.getByRole('button', { name: 'Try the demo', exact: true }).click()
  await page.locator('.team-now, .modal-backdrop').first().waitFor()
  if (await page.locator('.modal-backdrop').isVisible()) await page.keyboard.press('Escape')
  await page.locator('.team-login').nth(4).waitFor()
  assert.equal(new URL(page.url()).hash, hash)
}

try {
  browser = await engine.launch({ executablePath: engine === chromium ? process.env.STUDY_CHROME_PATH : undefined })
  await scenario('ordinary and tracked bookmarks need no recovery request', async (page, _context, requests) => {
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    for (const search of ['', '?utm_source=chatgpt.com']) {
      const url = origin + directory + search + '#/dashboard'
      await page.goto(url)
      await page.getByRole('button', { name: 'Try the demo', exact: true }).waitFor()
      assert.equal(page.url(), url)
    }
    await expectDemo(page)
    assert.deepEqual(requests, [directory, directory + '?utm_source=chatgpt.com'])
    assert.deepEqual(errors, [])
  })

  await scenario('a failed entry module recovers once with history and preferences intact', async (page, context, requests) => {
    const address = directory + '?utm_source=chatgpt.com&ref=two%20words'
    await serveShell(context, shell.replace(moduleEntry, '$1./missing-entry.js'))
    await context.route('**/missing-entry.js', route => route.fulfill({ status: 404 }))
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('workaddict.recovery-test')) {
        localStorage.setItem('workaddict.theme', 'dark')
        sessionStorage.setItem('workaddict.recovery-test', 'present')
      }
    })
    await page.goto(origin + address + '#/dashboard', { waitUntil: 'commit' })
    await expectDemo(page)
    assert.equal(page.url(), origin + address + '#/dashboard')
    expectRecovery(requests, address)
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
    assert.equal(await page.evaluate(() => sessionStorage.getItem('workaddict.recovery-test')), 'present')
  })

  await scenario('the recovery host can redirect to an extensionless document', async (page, context, requests) => {
    redirectRecovery = true
    try {
      await serveShell(context, shell.replace(moduleEntry, '$1./missing-entry.js'))
      await context.route('**/missing-entry.js', route => route.fulfill({ status: 404 }))
      const address = directory + '?utm_source=chatgpt.com'
      const url = origin + address + '#/dashboard'
      await page.goto(url, { waitUntil: 'commit' })
      await expectDemo(page)
      assert.equal(page.url(), url)
      assert.equal(requests.length, 3)
      expectRecovery(requests.slice(0, 2), address)
      assert.equal(new URL(requests[2], origin).pathname, extensionless)
    } finally {
      redirectRecovery = false
    }
  })

  await scenario('a missing static dependency recovers before the router starts', async (page, context, requests) => {
    await serveShell(context, shell.replace(moduleEntry, '$1./broken-module.js'))
    await context.route('**/broken-module.js', route => route.fulfill({
      contentType: 'text/javascript', body: "import './missing-dependency.js'",
    }))
    await context.route('**/missing-dependency.js', route => route.fulfill({ status: 404 }))
    await page.goto(origin + directory + '#/dashboard', { waitUntil: 'commit' })
    await expectDemo(page)
    expectRecovery(requests, directory)
  })

  await scenario('a failed stylesheet recovers a bookmarked invitation', async (page, context, requests) => {
    const path = directory + 'index.html'
    const address = path + '?utm_source=chatgpt.com'
    const url = origin + address + '#/join?repo=study-team%2Fsynthetic'
    await serveShell(context, shell.replace(stylesheet, '$1./missing-entry.css'), path)
    await context.route('**/missing-entry.css', route => route.fulfill({ status: 404 }))
    await page.goto(url, { waitUntil: 'commit' })
    await page.getByRole('heading', { level: 1, name: /study-team\/synthetic/ }).waitFor()
    assert.equal(page.url(), url)
    expectRecovery(requests, address)
  })

  await scenario('a stylesheet failure cannot consume OAuth while recovery is still loading', async (page, context, requests) => {
    await serveShell(context, shell.replace(stylesheet, '$1./missing-entry.css'))
    await context.route('**/missing-entry.css', async route => {
      // Let the otherwise healthy module arrive before the stylesheet fails.
      await new Promise(resolve => setTimeout(resolve, 750))
      return route.fulfill({ status: 404 })
    })
    let duringRecovery
    await context.route(url => url.pathname === recovery, async route => {
      await new Promise(resolve => setTimeout(resolve, 350))
      duringRecovery = page.url()
      return route.continue()
    })
    const address = directory + '?code=demo-oauth-code&state=demo-oauth-state&setup_action=synthetic'
    const original = origin + address + '#/dashboard'
    await page.goto(original, { waitUntil: 'commit' })
    await page.waitForURL(url => /[?&]reason=oauth_attempt_missing(?:&|$)/.test(url.hash))
    assert.equal(duringRecovery, original)
    expectRecovery(requests, address)
    assert.equal(new URL(page.url()).search, '')
  })

  await scenario('a failed recovery stops and offers a retry', async (page, context, requests) => {
    const broken = shell.replace(moduleEntry, '$1./missing-entry.js')
    await serveShell(context, broken, directory, { times: 1 })
    await serveShell(context, broken, recovery)
    await context.route('**/missing-entry.js', route => route.fulfill({ status: 404 }))
    const address = directory + '?utm_source=chatgpt.com'
    await page.goto(origin + address + '#/dashboard', { waitUntil: 'commit' })
    await page.locator('#startup-failure').waitFor()
    expectRecovery(requests, address)
    await page.getByRole('button', { name: 'Try again', exact: true }).click()
    await expectDemo(page)
    assert.equal(page.url(), origin + address + '#/dashboard')
    assert.equal(requests.length, 3)
    assert.equal(requests[2], address)
  })

  await scenario('a pre-recovery bookmark keeps the exact OAuth callback address until startup', async (page, context, requests) => {
    // Serve a cached pre-recovery shell that only knows the previous initial module filename.
    const old = shell.replace(/<script>\s*\/\/ Runs in the built HTML[\s\S]*?<\/script>/, '')
      .replace(moduleEntry, '$1./assets/index-Dhy46jJO.js')
    const entry = shell.match(/<script data-entry-resource[^>]+ src="([^"]+)"/)[1]
    await serveShell(context, old)
    let unblock
    const held = new Promise((resolve) => { unblock = resolve })
    await context.route(new URL(entry, origin + directory).href, async route => {
      await held
      return route.continue()
    })
    const suffix = '?code=demo-oauth-code&state=demo-oauth-state&setup_action=synthetic&utm_source=chatgpt.com'
    const address = directory + suffix
    const url = origin + address + '#/dashboard'
    const recovering = page.waitForRequest(request => request.isNavigationRequest() && new URL(request.url()).pathname === recovery)
    const loaded = page.goto(url, { waitUntil: 'commit' })
    try {
      await recovering
      await page.waitForFunction(expected => location.href === expected &&
        document.querySelector('meta[name="robots"][content="noindex, nofollow"]'), url)
      expectRecovery(requests, address)
    } finally {
      unblock()
    }
    await loaded
    await page.waitForURL(url => /[?&]reason=oauth_attempt_missing(?:&|$)/.test(url.hash))
    assert.equal(new URL(page.url()).search, '')
  })
} finally {
  await browser?.close()
  server.httpServer.close()
}
