import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'

const root = resolve('dist-messaging-acceptance')
const origin = 'https://arne753.github.io'
const base = '/workaddict-study/'
const sandbox = 'arne753/workaddict-study-sandbox'
const worker = 'https://workaddict-study-messaging-sandbox.arne753.workers.dev'
const api = `${worker}/api/messages/`
const html = await readFile(resolve(root, 'index.html'), 'utf8')
assert.ok(html.includes(worker), 'Build the sandbox-only acceptance bundle first.')
const prompt = createInterface({ input: process.stdin, output: process.stdout, terminal: true })

async function until(predicate, seconds = 30) {
  for (let count = 0; count < seconds * 5; count++) {
    if (await predicate()) return
    await delay(200)
  }
  throw new Error('Timed out waiting for acceptance evidence')
}

async function open(browser) {
  const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block' })
  await context.route(`${origin}/**`, async (route) => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith(base)) return route.abort()
    const relative = url.pathname.slice(base.length) || 'index.html'
    const file = resolve(root, relative)
    if (!file.startsWith(`${root}${sep}`) || !/^[a-zA-Z0-9._/-]+$/.test(relative)) return route.abort()
    return route.fulfill({ path: file, headers: { 'Cache-Control': 'no-store' } })
  })
  let verifiedPrivate = false
  const repoPath = `/repos/${sandbox}`
  await context.route('https://api.github.com/**', async (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname === repoPath && route.request().method() === 'GET') {
      const response = await route.fetch({ maxRedirects: 0 })
      if (response.ok()) {
        const info = await response.json()
        verifiedPrivate = info.private === true && info.id === 1483787384
        if (!verifiedPrivate) return route.abort()
      } else if (response.status() !== 304 || !verifiedPrivate) verifiedPrivate = false
      return route.fulfill({ response })
    }
    if (pathname.startsWith(`${repoPath}/`)) return verifiedPrivate ? route.continue() : route.abort()
    if (/^\/user(?:\/installations(?:\/\d+\/repositories)?)?$/.test(pathname)) return route.continue()
    return route.abort()
  })
  await context.route('https://*.workers.dev/**', (route) => {
    const target = new URL(route.request().url()).origin
    return target === worker || target === 'https://workaddict-study-login.arne753.workers.dev'
      ? route.continue() : route.abort()
  })
  const page = await context.newPage()
  const evidence = { inbox: null, github: 0, messaging: 0, wrongWorkspaceDenied: false }
  await page.route(`${api}session`, async (route) => {
    if (route.request().method() === 'POST' && !evidence.wrongWorkspaceDenied) {
      const request = route.request().postDataJSON()
      const otherWorkspace = await route.fetch({ maxRedirects: 0, postData: JSON.stringify({ ...request, branch: 'not-allowlisted' }) })
      evidence.wrongWorkspaceDenied = otherWorkspace.status() === 403
    }
    return route.continue()
  })
  page.on('request', (request) => {
    const url = request.url()
    if (url.startsWith(api)) evidence.messaging++
    if (url.startsWith('https://api.github.com/')) evidence.github++
  })
  page.on('response', async (response) => {
    if (response.ok() && response.url() === `${api}inbox` && response.request().method() === 'GET') {
      evidence.inbox = await response.json().catch(() => null)
    }
  })
  await page.goto(`${origin}${base}#/join?repo=${sandbox}&branch=main`)
  return { page, context, evidence, isPrivate: () => verifiedPrivate }
}

function memberButton(page, login) {
  assert.match(login, /^[a-z0-9][a-z0-9-]{0,38}$/)
  return page.locator('.team-person-cell').filter({ has: page.locator(`.team-login[title="@${login}"]`) }).locator('.messages-member')
}

let browser
let phase = 'starting isolated browsers'
try {
  browser = await chromium.launch({ headless: false, executablePath: process.env.STUDY_CHROME_PATH })
  const owner = await open(browser)
  const member = await open(browser)
  phase = 'real GitHub App sign-in'
  await prompt.question('Sign in to the first window as the sandbox owner, and the second as a sandbox Worker. Open Dashboard in both and confirm the roles, then press Enter. Do not select any other repository. ')
  for (const profile of [owner, member]) {
    await profile.page.bringToFront()
    await until(() => profile.isPrivate() && Boolean(profile.evidence.inbox?.login))
    assert.ok(profile.evidence.wrongWorkspaceDenied)
    assert.ok(!await profile.page.getByLabel('Synthetic test key').count())
  }
  assert.notEqual(owner.evidence.inbox.login, member.evidence.inbox.login)
  const ownerLogin = owner.evidence.inbox.login
  const workerLogin = member.evidence.inbox.login
  phase = 'delivery, unread, retry and receipts'
  const note = `Synthetic messaging acceptance ${randomUUID().slice(0, 8)}\nSecond line.`
  await owner.page.bringToFront()
  await memberButton(owner.page, workerLogin).click()
  const composer = owner.page.getByRole('dialog', { name: 'Messages' }).getByRole('textbox')
  let delivered = false
  await owner.page.route(`${api}thread`, async (route) => {
    if (route.request().method() !== 'POST' || delivered) return route.continue()
    const request = route.request().postDataJSON()
    const forged = await route.fetch({ maxRedirects: 0, postData: JSON.stringify({ ...request, sender: workerLogin }) })
    assert.equal(forged.status(), 400)
    const unrelated = await route.fetch({ maxRedirects: 0, postData: JSON.stringify({ ...request, peer: 'not-in-sandbox-roster' }) })
    assert.equal(unrelated.status(), 404)
    const response = await route.fetch({ maxRedirects: 0 })
    delivered = response.status() === 200
    if (delivered) return route.abort('failed')
    return route.fulfill({ response })
  })
  await composer.fill(note)
  await composer.press('Enter')
  await until(() => delivered)
  await owner.page.getByRole('dialog', { name: 'Messages' }).getByRole('button', { name: 'Retry', exact: true }).click()
  await member.page.bringToFront()
  await member.page.reload()
  const sender = memberButton(member.page, ownerLogin)
  await until(async () => await sender.getAttribute('data-unread', { timeout: 1000 }).catch(() => null) === 'true')
  assert.match(await member.page.locator('.messages-button').getAttribute('aria-label'), /unread/)
  await sender.click()
  const dialog = member.page.getByRole('dialog', { name: 'Messages' })
  const received = dialog.locator('.messages-bubble p').filter({ hasText: note.split('\n')[0] })
  await received.waitFor()
  assert.equal(await received.count(), 1)
  await until(() => member.evidence.inbox?.peers.find(({ login }) => login === ownerLogin)?.unread === 0)
  const reply = `Synthetic Worker reply ${randomUUID().slice(0, 8)}.`
  const receipt = member.page.waitForResponse((response) => response.url() === `${api}thread` &&
    response.request().method() === 'POST' && response.status() === 200)
  await dialog.getByRole('textbox').fill(reply)
  await dialog.getByRole('textbox').press('Enter')
  await receipt
  await owner.page.bringToFront()
  await owner.page.getByRole('dialog', { name: 'Messages' }).getByText(reply, { exact: true }).waitFor()
  console.log('Real sandbox sign-in, two-account delivery, unread and deduplicated retry passed.')
  console.log(JSON.stringify({ browserGitHubRequests: owner.evidence.github + member.evidence.github,
    browserCloudflareRequests: owner.evidence.messaging + member.evidence.messaging }))
  await prompt.question('Complete the remaining sandbox acceptance checks in DEPLOYMENT.md. Press Enter to close both browsers. ')
} catch {
  console.error(`Acceptance did not complete during ${phase}. No credential or callback details are logged.`)
  process.exitCode = 1
} finally {
  prompt.close()
  await browser?.close()
}
