import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const DATA_METADATA = 'GET /repos/synthetic/study-benchmark'
const PUBLIC_SOURCE = 'https://api.github.com/repos/arne753/workaddict-study'
const TIMER = 'timers/student-1.json'

export async function verifyStudyDiagnostics({ dashboardFixture, dashboardDate, visit, origin, arrive, screenshotDir }) {
  const api = dashboardFixture()
  api.admins.add('student-1')
  api.repoSizeKb = 85_000
  api.rateLimit = () => ({ 'x-ratelimit-limit': '8000', 'x-ratelimit-used': '2211', 'x-ratelimit-remaining': '5789',
    'x-ratelimit-reset': String(Math.floor(dashboardDate.getTime() / 1000) + 3600), 'x-ratelimit-resource': 'core' })
  const { context, page } = await visit(api, 'student-1', { viewport: { width: 1360, height: 980 } })
  try {
    let sourceChecks = 0
    await context.route(PUBLIC_SOURCE, async (route) => {
      const preflight = route.request().method() === 'OPTIONS'
      if (!preflight) sourceChecks += 1
      return route.fulfill({ status: preflight ? 204 : 200,
        headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' },
        ...(preflight ? {} : { json: { size: 12_500, private: false } }) })
    })
    await page.clock.install({ time: dashboardDate })
    const template = api.json('timers/student-2.json')
    api.putRaw(TIMER, JSON.stringify({ ...template, id: 'tab-timer-synthetic', login: 'student-1',
      start: new Date(dashboardDate.getTime() - 3_600_000).toISOString(), description: 'SYNTHETIC description not for diagnostics' }))
    await arrive(page, 'Dashboard', true, api, false)
    await page.waitForFunction(() => /^01:00:\d\d — Synthetic subject \| Workaddict$/.test(document.title))
    const title = await page.title()
    const calls = api.calls.length
    await page.clock.runFor(2500)
    const tickedTitle = await page.title()
    assert.notEqual(tickedTitle, title, 'The tab ticks locally')
    assert.deepEqual(api.calls.slice(calls), [], 'Local title ticking makes no HTTP requests')

    api.putRaw(TIMER, JSON.stringify({ ...api.json(TIMER), projectId: 'archived-methods' }))
    const observed = await page.evaluate(() => Date.now())
    await page.clock.runFor(8100)
    await page.waitForFunction(() => document.title.includes('Archived methods'))
    const changedTitle = await page.title()
    const reflected = await page.evaluate(() => Date.now())
    assert.ok(reflected - observed < 13_000, 'Confirmed remote title update follows existing synchronization')
    await arrive(page, 'Settings', false, api, false)
    assert.match(await page.title(), /Archived methods/)
    const panel = page.getByRole('region', { name: 'Workspace diagnostics', exact: true })
    await panel.waitFor()
    await panel.getByText('85 MB', { exact: true }).waitFor()
    assert.match(await panel.innerText(), /Private/)
    const usage = page.getByRole('region', { name: 'GitHub API usage' })
    await usage.getByText(/8,000/).waitFor()
    assert.equal(sourceChecks, 0, 'No background source metadata request')
    const before = api.calls.length
    await panel.getByRole('button', { name: 'Check repository sizes' }).click()
    await panel.getByText('12.5 MB', { exact: true }).waitFor()
    assert.equal(sourceChecks, 1)
    assert.deepEqual(api.calls.slice(before).filter((call) => call === DATA_METADATA), [DATA_METADATA])
    assert.ok(!api.calls.slice(before).some((call) => call.includes('/git/blobs/')))
    assert.doesNotMatch(await panel.innerText(), /token|Bearer|SYNTHETIC description|synthetic\/study-benchmark/i)
    if (screenshotDir) {
      await mkdir(screenshotDir, { recursive: true })
      await panel.screenshot({ path: join(screenshotDir, 'owner-diagnostics-synthetic.png'), animations: 'disabled' })
      await usage.screenshot({ path: join(screenshotDir, 'owner-quota-synthetic.png'), animations: 'disabled' })
    }

    const stop = page.locator('.header-timer .stop-btn')
    await stop.click()
    await page.waitForFunction(() => !document.title.includes('| Workaddict'))
    const normalTitle = await page.title()
    assert.ok(!normalTitle.includes('Archived methods'))
    if (screenshotDir) await writeFile(join(screenshotDir, 'tab-timer-synthetic.txt'),
      `Read from the synthetic browser tab title. No production records used.\n\nRunning: ${title}\nLocal tick: ${tickedTitle}\nConfirmed remote project: ${changedTitle}\nAfter stop: ${normalTitle}\n`)
    console.log(JSON.stringify({ label: 'Browser tab confirmed remote title update', simulatedMs: reflected - observed, titleTickRequests: 0 }))
  } finally { await context.close() }

  const worker = await visit(api, 'student-2')
  try {
    await worker.page.clock.setFixedTime(dashboardDate)
    await worker.page.goto(`${origin}/#/settings`)
    await worker.page.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
    assert.equal(await worker.page.getByRole('region', { name: 'Workspace diagnostics' }).count(), 0)
    assert.equal(await worker.page.getByRole('region', { name: 'GitHub API usage' }).count(), 0)
  } finally { await worker.context.close() }
  console.log('Owner diagnostics and own-tab title: scoped data, quota metadata, confirmed project, local tick and restore checks passed.')
}
