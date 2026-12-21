import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'

const local = process.argv.includes('--local')
const origin = local ? 'http://127.0.0.1:4174' : process.env.STUDY_SUGGESTIONS_PAGES
if (!local) assert.match(origin ?? '', /^https:\/\/[a-z0-9-]+\.workaddict-study-preview\.pages\.dev$/)

async function verify(page, width, theme) {
  const unexpectedRequests = []
  page.on('request', (request) => {
    if (new URL(request.url()).origin !== origin) unexpectedRequests.push(new URL(request.url()).origin)
  })
  const root = await page.goto(origin)
  const policy = local ? await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
    : root.headers()['content-security-policy']
  assert.match(policy, /connect-src 'none'/)
  await page.getByRole('button', { name: /^Try the demo$/i }).click()
  const dashboard = page.getByRole('link', { name: 'Dashboard', exact: true })
  const welcome = page.locator('.modal-backdrop')
  await dashboard.or(welcome).first().waitFor()
  if (await welcome.isVisible()) await page.keyboard.press('Escape')
  await dashboard.click()

  const section = page.locator('.feature-suggestions')
  const suggest = section.getByRole('button', { name: 'Suggest', exact: true })
  const shortcut = page.getByRole('button', { name: 'Go to feature suggestions', exact: true })
  await suggest.waitFor()
  assert.equal((await section.innerText()).trim(), 'Suggest')
  assert.equal(await section.getByRole('heading').count(), 0)
  assert.equal(await shortcut.count(), 0)
  const scheme = await section.evaluate((element) => getComputedStyle(element).colorScheme)
  assert.equal(scheme, theme)

  const add = async (name, description) => {
    await suggest.click()
    const form = page.getByRole('dialog', { name: 'Suggest' })
    const feature = form.getByLabel('Feature name')
    const details = form.getByLabel('Clear description')
    assert.equal(await feature.getAttribute('required'), '')
    assert.equal(await details.getAttribute('required'), '')
    const bounds = await form.boundingBox()
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1)
    await feature.fill(name)
    await details.fill(description)
    await form.getByRole('button', { name: 'Save' }).click()
    await form.waitFor({ state: 'hidden' })
    await section.getByRole('heading', { name, exact: true }).waitFor()
  }
  await add('Calendar notes', 'Add room for notes so a member can keep context near each calendar block.')
  assert.equal(await suggest.getAttribute('aria-disabled'), 'true')
  const board = page.getByRole('region', { name: 'Feature suggestions' })
  await shortcut.waitFor()
  assert.equal(await page.locator('.messages-button + .suggestions-jump').count(), 1)
  assert.equal(await shortcut.locator('.suggestions-badge').count(), 0, 'Own proposals do not count as unanswered')
  await shortcut.click()
  const boardHeading = board.getByRole('heading', { name: 'Feature suggestions' })
  assert.equal(await boardHeading.evaluate((element) => {
    const bounds = element.getBoundingClientRect()
    return document.activeElement === element && bounds.top >= 0 && bounds.bottom <= innerHeight
  }), true)
  const rows = board.getByRole('listitem')
  assert.deepEqual(await rows.getByRole('heading').allTextContents(), ['Calendar notes'])
  const elementBounds = await rows.first().boundingBox()
  const controlBounds = await rows.first().locator('.feature-suggestion-actions').boundingBox()
  assert.ok(elementBounds && controlBounds && controlBounds.x >= elementBounds.x &&
    controlBounds.x + controlBounds.width <= elementBounds.x + elementBounds.width + 1)
  assert.equal(await board.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), true)

  await rows.first().getByRole('button', { name: 'Support', exact: true }).click()
  const count = rows.first().getByRole('button', { name: 'Support votes (1)', exact: true })
  if (width < 620) await count.tap()
  else await count.hover()
  const roster = page.getByRole('region', { name: 'Support votes (1)', exact: true })
  await roster.waitFor()
  assert.equal((await roster.innerText()).trim(), 'you')
  const tip = await roster.boundingBox()
  assert.ok(tip && tip.x >= 0 && tip.x + tip.width <= width + 1)
  if (width >= 620) {
    await count.click()
    await count.press('Tab')
    assert.equal(await roster.evaluate((element) => element === document.activeElement), true)
  }
  await page.keyboard.press('Escape')
  await roster.waitFor({ state: 'hidden' })
  await count.waitFor()

  await rows.first().getByRole('button', { name: 'Neutral', exact: true }).click()
  await rows.first().getByRole('button', { name: 'Neutral votes (1)' }).waitFor()
  await rows.first().getByRole('button', { name: 'Against', exact: true }).click()
  await rows.first().getByRole('button', { name: 'Against votes (1)' }).waitFor()
  await rows.first().getByRole('button', { name: 'Against', exact: true }).click()
  await rows.first().getByRole('button', { name: 'Against votes (0)' }).waitFor()

  await page.getByRole('button', { name: /^Range:/ }).click()
  await page.getByRole('button', { name: 'Today', exact: true }).click()
  assert.equal(await rows.count(), 1)

  await board.getByRole('button', { name: 'Complete Calendar notes' }).click()
  await board.waitFor({ state: 'hidden' })
  await add('Quick subject filter', 'Pin a subject or group to the top of the picker.')
  const quickFilter = board.getByRole('heading', { name: 'Quick subject filter' })
  const remove = board.getByRole('button', { name: 'Delete Quick subject filter' })
  await remove.click()
  let dialog = page.getByRole('dialog', { name: 'Delete' })
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await quickFilter.waitFor()
  await remove.click()
  dialog = page.getByRole('dialog', { name: 'Delete' })
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await board.waitFor({ state: 'hidden' })
  await section.locator('.feature-suggest[aria-disabled="false"]').waitFor()
  assert.equal((await section.innerText()).trim(), 'Suggest')
  assert.equal(await shortcut.count(), 0)
  assert.deepEqual(unexpectedRequests, [])
  console.log(`${width}px ${theme}: empty state, form, board, voter list and owner actions passed.`)
}

let server, browser
try {
  if (local) {
    const { preview } = await import('vite')
    server = await preview({ build: { outDir: 'dist-preview' }, preview: { host: '127.0.0.1', port: 4174, strictPort: true } })
  }
  const engine = process.env.STUDY_BROWSER === 'webkit' ? webkit : chromium
  browser = await engine.launch({ executablePath: engine === chromium ? process.env.STUDY_CHROME_PATH : undefined })
  for (const width of [1360, 320]) {
    for (const colorScheme of ['light', 'dark']) {
      const page = await browser.newPage({
        locale: 'en-US', viewport: { width, height: 844 }, colorScheme, hasTouch: width < 620, isMobile: width < 620,
      })
      page.setDefaultTimeout(12_000)
      try {
        await verify(page, width, colorScheme)
      } finally {
        await page.close()
      }
    }
  }
} finally {
  await browser?.close()
  await server?.close()
}
