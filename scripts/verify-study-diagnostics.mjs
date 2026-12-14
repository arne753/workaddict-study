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
  let normalTitle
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
    const afterLocalTick = await page.title()
    assert.notEqual(afterLocalTick, title, 'The tab ticks locally')
    assert.deepEqual(api.calls.slice(calls), [], 'Local title ticking makes no HTTP requests')

    api.putRaw(TIMER, JSON.stringify({ ...api.json(TIMER), projectId: 'archived-methods' }))
    const observed = await page.evaluate(() => Date.now())
    await page.clock.runFor(8100)
    await page.waitForFunction(() => document.title.includes('Archived methods'))
    const reflected = await page.evaluate(() => Date.now())
    const afterRemoteChange = await page.title()
    assert.ok(reflected - observed < 13_000, 'Confirmed remote title update follows existing synchronization')
    await page.locator('.wrapped-entry').click()
    const story = page.locator('.wrapped-dialog')
    await story.waitFor()
    assert.match(await page.title(), /Archived methods \| Workaddict$/)
    await story.locator('.wrapped-close').click()
    await story.waitFor({ state: 'detached' })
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

    await page.locator('.header-timer .stop-btn').click()
    await page.waitForFunction(() => !document.title.includes('| Workaddict'))
    const afterStop = await page.title()
    normalTitle = afterStop
    assert.ok(!afterStop.includes('Archived methods'))

    await arrive(page, 'Statistics', false, api, false)
    const historyPath = 'entries/student-1/2026-10.json'
    api.putRaw(historyPath, JSON.stringify(api.json(historyPath)))
    const failedBlob = `/git/blobs/${api.files.get(historyPath).sha}`
    api.fail = (method, path) => method === 'GET' && path.endsWith(failedBlob) ? 503 : undefined
    await page.clock.runFor(2500)
    const refresh = page.getByRole('button', { name: 'Refresh statistics', exact: true })
    await refresh.click()
    const warning = page.getByText(/could not refresh statistics/i)
    await warning.waitFor()
    api.fail = undefined
    await refresh.click()
    await warning.waitFor({ state: 'hidden' })

    await arrive(page, 'Settings', false, api, false)
    await panel.waitFor()
    await panel.getByText('Recent synchronization issues (1)', { exact: true }).click()
    const issue = panel.getByRole('listitem').filter({ hasText: /Study history.*Read failed/ })
    await issue.waitFor()
    assert.ok(await issue.locator('time').getAttribute('datetime'))
    assert.doesNotMatch(await panel.innerText(), /Simulated failure|git\/blobs|student-1|SYNTHETIC description/)
    if (screenshotDir) {
      await mkdir(screenshotDir, { recursive: true })
      for (const [region, file] of [[panel, 'owner-diagnostics-synthetic.png'], [usage, 'owner-quota-synthetic.png']]) {
        await region.evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().top - 76))
        await region.screenshot({ path: join(screenshotDir, file), animations: 'disabled' })
      }
    }

    if (screenshotDir) await writeFile(join(screenshotDir, 'tab-timer-synthetic.txt'),
      `Read from the synthetic browser tab title. No production records used.\n\nRunning: ${title}\nLocal tick: ${afterLocalTick}\nConfirmed remote project: ${afterRemoteChange}\nAfter stop: ${afterStop}\n`)
    api.admins.delete('student-1')
    await panel.getByRole('button', { name: 'Check repository sizes' }).click()
    await panel.waitFor({ state: 'hidden' })
    await usage.waitFor({ state: 'hidden' })
    assert.equal(sourceChecks, 1, 'A denied size check makes no source request')
    console.log(JSON.stringify({ label: 'Browser tab confirmed remote title update', simulatedMs: reflected - observed, titleTickRequests: 0,
      initial: title, afterLocalTick, afterRemoteChange, afterStop }))
  } finally { await context.close() }

  const worker = await visit(api, 'student-2')
  try {
    await worker.page.clock.setFixedTime(dashboardDate)
    await worker.page.goto(`${origin}/#/settings`)
    await worker.page.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
    assert.equal(await worker.page.getByRole('region', { name: 'Workspace diagnostics' }).count(), 0)
    assert.equal(await worker.page.getByRole('region', { name: 'GitHub API usage' }).count(), 0)
    await worker.page.waitForFunction(() => /\d\d:\d\d:\d\d — .+ \| Workaddict$/.test(document.title))
    await worker.page.locator('[data-tour="menu"]').click()
    await worker.page.getByRole('menuitem', { name: 'Sign out', exact: true }).click()
    await worker.page.waitForFunction((title) => document.title === title, normalTitle)
  } finally { await worker.context.close() }
  console.log('Owner diagnostics and own-tab title: scope, failure retention, demotion, quota, confirmed project, local tick and restore checks passed.')
}
