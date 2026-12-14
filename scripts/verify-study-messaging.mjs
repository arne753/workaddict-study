import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright'

const pages = process.env.STUDY_MESSAGING_PAGES
const worker = process.env.STUDY_MESSAGING_WORKER
const photos = process.env.STUDY_MESSAGING_SCREENSHOTS
if (!pages && !worker) throw new Error('Set STUDY_MESSAGING_PAGES and/or STUDY_MESSAGING_WORKER to the isolated HTTPS origin.')

async function openDashboard(page, origin) {
  await page.goto(origin)
  await page.getByRole('button', { name: /^Try the demo$/i }).click()
  await page.locator('.modal-backdrop').waitFor({ state: 'visible', timeout: 5000 }).catch(() => undefined)
  if (await page.locator('.modal-backdrop').isVisible()) await page.keyboard.press('Escape')
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
  await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor()
}

if (worker) {
  assert.match(worker, /^https:\/\/workaddict-study-messaging-test\.[a-z0-9-]+\.workers\.dev$/)
  const keys = JSON.parse(await readFile(new URL('../messaging-test/.local/keys.json', import.meta.url), 'utf8'))
  const root = await fetch(worker, { signal: AbortSignal.timeout(10_000) })
  assert.equal(root.status, 200)
  assert.match(root.headers.get('Content-Security-Policy'), /connect-src 'self'/)
  async function api(path, key, body) {
    const response = await fetch(`${worker}/api/messages/${path}`, {
      headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined, redirect: 'error', signal: AbortSignal.timeout(10_000),
    })
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    return { status: response.status, data: await response.json() }
  }
  assert.equal((await api('inbox')).status, 401)
  const before = await api('thread?peer=kim', keys.sam)
  assert.equal(before.status, 200)
  assert.ok(!before.data.messages.some((message) => message.body.includes('already expired')))
  const marker = randomUUID().slice(0, 8)
  const note = { id: randomUUID(), attemptedAt: Date.now(), peer: 'sam', text: `Hosted check ${marker}: compare Chapter 3 notes at lunch?` }
  assert.equal((await api('thread', keys.you, { ...note, sender: 'kim' })).status, 400)
  assert.equal((await api('thread', keys.you, note)).status, 200)
  assert.equal((await api('thread', keys.you, note)).status, 200)
  const received = await api('thread?peer=you', keys.sam)
  assert.deepEqual(received.data.messages.filter((message) => message.id === note.id).map((message) => message.unread), [1])
  assert.equal((await api('thread?peer=you', keys['control-sam'])).status, 404)
  assert.ok(!(await api('thread?peer=sam', keys.kim)).data.messages.some((message) => message.id === note.id))
  assert.equal((await api('read', keys.sam, { peer: 'you', ids: [note.id] })).status, 200)
  const reply = { id: randomUUID(), attemptedAt: Date.now(), peer: 'you', text: `Hosted check ${marker}: yes, after the mock exam.`, replyTo: note.id }
  assert.equal((await api('thread', keys.sam, reply)).status, 200)
  assert.equal((await api('thread?peer=sam', keys.you)).data.messages.find((message) => message.id === reply.id)?.replyTo, note.id)
  assert.equal((await api('thread?peer=you', keys.sam)).data.messages.find((message) => message.id === note.id)?.unread, 0)
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ locale: 'en-US' })
    await openDashboard(page, worker)
    await page.getByRole('button', { name: 'Messages', exact: true }).click()
    await page.getByLabel('Synthetic test key').fill(keys.you)
    await page.getByRole('button', { name: 'Connect', exact: true }).click()
    await page.getByText('Testing as you').waitFor()
    await page.getByRole('button', { name: /^sam\b/ }).click()
    await page.getByText(reply.text, { exact: true }).waitFor()
    const browserNote = `Browser check ${marker}: good luck at the mock exam!`
    await page.getByRole('textbox', { name: 'Message to sam' }).fill(browserNote)
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await page.getByText(browserNote, { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Disconnect' }).click()
    await page.getByLabel('Synthetic test key').fill(keys.sam)
    await page.getByRole('button', { name: 'Connect', exact: true }).click()
    await page.getByRole('button', { name: /you.*unread/ }).click()
    await page.getByText(browserNote, { exact: true }).waitFor()
  } finally { await browser.close() }
  console.log('Hosted Worker and D1 pass: no-store, identity, authorization, tenant isolation, expiry, retry, delivery, replies, read state, and Dashboard connection.')
}

if (pages) {
  assert.match(pages, /^https:\/\/[a-z0-9-]+\.workaddict-study-preview\.pages\.dev$/)
  const browser = await chromium.launch()
  try {
    for (const mobile of [false, true]) for (const colorScheme of ['light', 'dark']) {
      const layout = mobile ? 'mobile' : 'desktop'
      const page = await browser.newPage({ locale: 'en-US', colorScheme, isMobile: mobile, hasTouch: mobile,
        viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 920 } })
      const external = []
      page.on('request', (request) => { if (!request.url().startsWith(pages)) external.push(request.url()) })
      const root = await page.goto(pages)
      assert.match(root.headers()['content-security-policy'], /connect-src 'none'/)
      await openDashboard(page, pages)
      await page.getByRole('button', { name: 'Messages, 2 unread', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Message sam', exact: true }).click()
      const drawer = page.getByRole('dialog', { name: 'Messages' })
      await drawer.getByText(/thermodynamics practice set/).first().waitFor()
      const bounds = await drawer.boundingBox()
      assert.ok(mobile ? bounds.width === 390 : bounds.width >= 375 && bounds.width <= 422)
      if (photos) await page.screenshot({ path: join(photos, `${layout}-${colorScheme}.png`), animations: 'disabled' })

      const note = 'Can we do another practice set tomorrow?'
      await drawer.getByRole('button', { name: 'Reply', exact: true }).first().click()
      await drawer.getByRole('textbox', { name: 'Message to sam' }).fill(note)
      await drawer.getByRole('button', { name: 'Send', exact: true }).click()
      await drawer.getByText(note, { exact: true }).waitFor()
      await drawer.getByLabel('Try as').selectOption('sam')
      await drawer.getByRole('button', { name: /you.*unread/ }).click()
      await drawer.getByText(note, { exact: true }).waitFor()
      await drawer.getByText('Messages expire after 7 days.', { exact: true }).waitFor()
      await drawer.getByRole('button', { name: 'Advance 7 days' }).click()
      await drawer.getByText(/No recent messages/).waitFor()
      assert.equal(await drawer.getByText(note, { exact: true }).count(), 0)
      await page.keyboard.press('Escape')
      await drawer.waitFor({ state: 'hidden' })
      assert.equal(external.filter((url) => /api\.github|clockify\.me|\/api\/messages/.test(url)).length, 0)
      await page.close()
      console.log(`${layout} ${colorScheme}: simulated reply, switch account, unread, expiry, and dismiss passed.`)
    }
  } finally { await browser.close() }
}
