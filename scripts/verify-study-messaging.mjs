import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'

const local = process.argv.includes('--local')
const splitCoverage = process.argv.includes('--split-coverage')
const pages = local ? 'http://127.0.0.1:4174' : process.env.STUDY_MESSAGING_PAGES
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

async function setKeyboardViewport(page, top, height) {
  await page.evaluate(([offsetTop, viewportHeight]) => {
    Object.defineProperties(window.visualViewport, { height: { configurable: true, value: viewportHeight }, offsetTop: { configurable: true, value: offsetTop } })
    window.visualViewport.dispatchEvent(new Event('resize'))
  }, [top, height])
  await page.waitForFunction(([viewportTop, bottom]) => {
    const composer = document.querySelector('.messages-drawer textarea')
    const send = document.querySelector('.messages-drawer button[type="submit"]')
    return [composer, send].every((control) => {
      const bounds = control?.getBoundingClientRect()
      return bounds && bounds.width > 0 && bounds.height > 0 && bounds.top >= viewportTop && bounds.bottom <= bottom
    })
  }, [top, top + height])
}

async function restoreKeyboardViewport(page) {
  await page.evaluate(() => {
    delete window.visualViewport.height
    delete window.visualViewport.offsetTop
    window.visualViewport.dispatchEvent(new Event('resize'))
  })
}

if (worker) {
  assert.match(worker, /^https:\/\/workaddict-study-messaging-test\.[a-z0-9-]+\.workers\.dev$/)
  const keys = JSON.parse(await readFile(new URL('../messaging-test/.local/keys.json', import.meta.url), 'utf8'))
  const root = await fetch(worker, { signal: AbortSignal.timeout(10_000) })
  assert.equal(root.status, 200)
  assert.match(root.headers.get('Content-Security-Policy'), /connect-src 'self'/)
  const counts = { api: 0, browser: 0, github: 0 }
  async function api(path, key, body) {
    counts.api++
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
  const note = { id: randomUUID(), attemptedAt: Date.now(), peer: 'sam', text: `Hosted check ${marker}: compare Chapter 3 notes at lunch?\n${'Synthetic study note. '.repeat(30).trimEnd()}` }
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
  const browser = await chromium.launch({ executablePath: process.env.STUDY_CHROME_PATH })
  try {
    const page = await browser.newPage({ locale: 'en-US' })
    page.on('request', (request) => {
      if (request.url().startsWith(`${worker}/api/messages/`)) counts.browser++
      if (new URL(request.url()).hostname === 'api.github.com') counts.github++
    })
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
    await page.getByRole('dialog', { name: 'Messages' }).getByRole('button', { name: /^you.*unread/ }).click()
    await page.getByText(browserNote, { exact: true }).waitFor()
  } finally { await browser.close() }
  assert.equal(counts.github, 0)
  console.log(JSON.stringify({ label: 'Hosted synthetic Cloudflare messaging calls', ...counts }))
  console.log('Hosted Worker and D1 pass: no-store, identity, authorization, tenant isolation, expiry, retry, delivery, replies, read state, and Dashboard connection.')
}

if (pages) {
  if (!local) assert.match(pages, /^https:\/\/[a-z0-9-]+\.workaddict-study-preview\.pages\.dev$/)
  let server, browser
  try {
    if (local) {
      const { preview } = await import('vite')
      server = await preview({ build: { outDir: 'dist-preview' }, preview: { host: '127.0.0.1', port: 4174, strictPort: true } })
    }
    const engine = process.env.STUDY_BROWSER === 'webkit' ? webkit : chromium
    browser = await engine.launch({ executablePath: engine === chromium ? process.env.STUDY_CHROME_PATH : undefined })
    const widths = splitCoverage || process.env.STUDY_MOBILE_MATRIX === '1' ? [320, 375, 390, 430] : [1360, 390]
    const themes = ['light', 'dark']
    const cases = widths.flatMap((width) => themes.map((colorScheme) => ({ width, colorScheme, geometry: splitCoverage })))
    if (splitCoverage) cases.push({ width: 390, colorScheme: 'light', geometry: false })
    async function verifyScenario(page, { width, colorScheme, geometry }) {
      const mobile = width !== 1360
      const layout = mobile ? `mobile ${width}px` : 'desktop'
      const external = []
      page.on('request', (request) => { if (!request.url().startsWith(pages)) external.push(request.url()) })
      const root = await page.goto(pages)
      const policy = local ? await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
        : root.headers()['content-security-policy']
      assert.match(policy, /connect-src 'none'/)
      await openDashboard(page, pages)
      await page.getByRole('button', { name: 'Messages, 2 unread', exact: true }).waitFor()
      const unreadSam = page.getByRole('button', { name: 'Message sam, 1 unread', exact: true })
      await unreadSam.waitFor()
      if (photos) await page.screenshot({ path: join(photos, `${layout}-${colorScheme}-indicator.png`), animations: 'disabled' })
      await unreadSam.click()
      const drawer = page.getByRole('dialog', { name: 'Messages' })
      await drawer.getByText(/thermodynamics practice set/).first().waitFor()
      const bounds = await drawer.boundingBox()
      assert.ok(mobile ? bounds.width === width : bounds.width >= 400 && bounds.width <= 450)
      if (photos) await page.screenshot({ path: join(photos, `${layout}-${colorScheme}.png`), animations: 'disabled' })

      const composer = drawer.getByRole('textbox', { name: 'Message to sam' })
      if (geometry) {
        await composer.fill('Synthetic keyboard layout check')
        await composer.press('Enter')
        assert.equal(await composer.inputValue(), 'Synthetic keyboard layout check\n', 'Touch Enter must not send')
        await setKeyboardViewport(page, 64, 420)
        await restoreKeyboardViewport(page)
        await page.setViewportSize({ width: 844, height: width })
        await setKeyboardViewport(page, 24, 260)
        await restoreKeyboardViewport(page)
        await page.keyboard.press('Escape')
        await drawer.waitFor({ state: 'hidden' })
        assert.equal(external.filter((url) => /api\.github|clockify\.me|\/api\/messages/.test(url)).length, 0)
        console.log(`${layout} ${colorScheme}: unread indicators, drawer and portrait/landscape composer geometry passed.`)
        return
      }
      const note = 'Can we do another practice set tomorrow?'
      await drawer.getByRole('button', { name: 'Reply', exact: true }).first().click()
      await composer.fill(note)
      await composer.press('Shift+Enter')
      assert.equal(await composer.inputValue(), `${note}\n`)
      const long = `${note}\n${'A synthetic line for the revision group.\n'.repeat(48).trimEnd()}`
      await composer.fill(long)
      await composer.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
      assert.equal(await composer.inputValue(), long, 'IME Enter must not send')
      if (mobile) {
        await composer.press('Enter')
        assert.equal(await composer.inputValue(), `${long}\n`, 'Touch Enter inserts a line break without sending')
        await setKeyboardViewport(page, 64, 420)
        await drawer.getByRole('button', { name: 'Send', exact: true }).click()
        await restoreKeyboardViewport(page)
      } else await composer.press('Enter')
      const delivered = drawer.locator('.messages-bubble p').filter({ hasText: note }).first()
      await delivered.waitFor()
      assert.equal(await delivered.textContent(), long)
      await drawer.locator('.messages-bubble').filter({ hasText: note }).first().getByRole('button', { name: 'Reply', exact: true }).waitFor({ state: 'attached' })
      if (mobile && width === 390) {
        await page.setViewportSize({ width: 844, height: 390 })
        await composer.focus()
        await setKeyboardViewport(page, 24, 260)
        await restoreKeyboardViewport(page)
        await page.setViewportSize({ width, height: 844 })
      }
      await drawer.getByRole('button', { name: 'Jump to latest ↓' }).waitFor({ state: 'hidden' })
      const history = drawer.getByRole('log')
      await page.waitForFunction(() => {
        const view = document.querySelector('.messages-history')
        if (!view || view.scrollHeight <= view.clientHeight) return false
        if (document.querySelector('.messages-latest')) return true
        view.scrollTop = 0
        return false
      })
      await drawer.getByRole('button', { name: 'Jump to latest ↓' }).waitFor()
      await composer.fill('Still reading this thread')
      if (mobile) await drawer.getByRole('button', { name: 'Send', exact: true }).click()
      else await composer.press('Enter')
      const newBubble = history.locator('.messages-bubble').filter({ hasText: 'Still reading this thread' })
      await newBubble.getByRole('button', { name: 'Reply', exact: true }).waitFor({ state: 'attached' })
      assert.ok(await history.evaluate((view) => view.scrollTop < 80), 'New messages must not pull the reader to the bottom')
      if (mobile && width === 390 && colorScheme === 'light') {
        await history.evaluate((view) => {
          for (const paragraph of view.querySelectorAll('.messages-bubble > p')) Object.assign(paragraph.style, { maxHeight: '1em', overflow: 'hidden' })
        })
        await page.setViewportSize({ width, height: 1180 })
        await page.waitForFunction(() => {
          const view = document.querySelector('.messages-history')
          return !!view && view.scrollHeight - view.clientHeight <= 1
        })
        const latest = drawer.getByRole('button', { name: 'Jump to latest ↓' })
        await latest.click()
        await latest.waitFor({ state: 'hidden' })
        await page.setViewportSize({ width, height: 844 })
      }
      await composer.fill('Draft stays in Sam’s conversation')
      await drawer.getByRole('button', { name: '← Conversations' }).click()
      await drawer.getByRole('button', { name: 'alex', exact: true }).click()
      assert.equal(await drawer.getByRole('textbox', { name: 'Message to alex' }).inputValue(), '')
      await drawer.getByRole('button', { name: '← Conversations' }).click()
      await drawer.getByRole('button', { name: 'sam', exact: true }).click()
      assert.equal(await composer.inputValue(), 'Draft stays in Sam’s conversation')
      await drawer.getByRole('button', { name: 'Close messages' }).click()
      await page.getByRole('button', { name: 'Message sam', exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Message kim, 1 unread' }).count(), 1)
      await page.getByRole('button', { name: 'Messages, 1 unread', exact: true }).click()
      await drawer.getByLabel('Try as').selectOption('sam')
      await drawer.getByRole('button', { name: /you.*unread/ }).click()
      await drawer.locator('.messages-bubble p').filter({ hasText: note }).waitFor({ state: 'attached' })
      await drawer.getByText('Messages expire after 7 days.', { exact: true }).waitFor()
      await drawer.getByRole('button', { name: 'Advance 7 days' }).click()
      await drawer.getByText(/No recent messages/).waitFor()
      assert.equal(await drawer.locator('.messages-bubble p').filter({ hasText: note }).count(), 0)
      await page.keyboard.press('Escape')
      await drawer.waitFor({ state: 'hidden' })
      assert.equal(external.filter((url) => /api\.github|clockify\.me|\/api\/messages/.test(url)).length, 0)
      if (!mobile && colorScheme === 'light') {
        await page.getByRole('link', { name: 'Settings', exact: true }).click()
        await page.getByLabel('Display name', { exact: true }).fill('Demo Student')
        await page.getByRole('button', { name: 'Save display name' }).click()
        await page.getByRole('status').filter({ hasText: /^Saved$/ }).waitFor()
        await page.getByRole('link', { name: 'People', exact: true }).click()
        await page.getByRole('button', { name: 'Edit display name for sam' }).click()
        const editor = page.getByRole('dialog', { name: 'Edit display name' })
        await editor.getByLabel('Display name', { exact: true }).fill('Sam Example')
        await editor.getByRole('button', { name: 'Save display name' }).click()
        await editor.waitFor({ state: 'hidden' })
        await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
        await page.locator('.team-login[title="@you"]').filter({ hasText: 'Demo Student' }).waitFor()
        await page.locator('.team-login[title="@sam"]').filter({ hasText: 'Sam Example' }).waitFor()
        await page.getByRole('button', { name: 'Messages', exact: true }).click()
        await page.getByRole('button', { name: 'Sam Example', exact: true }).click()
        await page.getByRole('textbox', { name: 'Message to Sam Example' }).waitFor()
        await page.keyboard.press('Escape')
      }
      console.log(`${layout} ${colorScheme}: unread, replies, multiline/IME, scrolling, draft isolation, account switching and expiry passed.`)
    }
    const failures = []
    for (const scenario of cases) {
      const { width, colorScheme, geometry } = scenario
      const mobile = width !== 1360
      let page
      try {
        page = await browser.newPage({ locale: 'en-US', colorScheme, isMobile: mobile, hasTouch: mobile,
          viewport: { width, height: mobile ? 844 : 920 } })
        page.setDefaultTimeout(12_000)
        await verifyScenario(page, scenario)
      } catch (error) {
        failures.push(new Error(`${width}px ${colorScheme} ${geometry ? 'geometry' : 'lifecycle'}`, { cause: error }))
      } finally {
        await page?.close().catch((error) => failures.push(new Error(`${width}px ${colorScheme}: page cleanup`, { cause: error })))
      }
    }
    if (failures.length) throw new AggregateError(failures, 'Messaging browser regressions')
  } finally { await browser?.close(); await server?.close() }
}
