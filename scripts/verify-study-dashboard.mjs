import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

export async function verifyStudyDashboard({ dashboardFixture, dashboardDate, visit, origin, latency }) {
  const photoDir = process.env.STUDY_BENCH_SCREENSHOTS
  if (photoDir) await mkdir(photoDir, { recursive: true })
  const shot = (page, name) => photoDir && page.screenshot({ path: join(photoDir, `${name}.png`), animations: 'disabled' })
  const api = dashboardFixture()
  const limit = 5000, used = 847
  api.admins.add('student-1')
  api.putRaw('roles.json', JSON.stringify({ roles: { 'student-2': 'leader' } }))
  api.rateLimit = () => ({ 'x-ratelimit-resource': 'core', 'x-ratelimit-limit': String(limit),
    'x-ratelimit-used': String(used), 'x-ratelimit-remaining': String(limit - used),
    'x-ratelimit-reset': String(dashboardDate.getTime() / 1000 + 37 * 60) })

  const enter = async (target, path) => {
    if (target.url() === 'about:blank') {
      await target.clock.install({ time: dashboardDate })
      await target.goto(`${origin}/#/${path}`)
    } else await target.evaluate((hash) => { location.hash = `/${hash}` }, path)
  }
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const bar = (page, login) => button(page, `Project breakdown for ${login}`)
  const heading = (page, name) => page.getByRole('heading', { name, level: 1, exact: true })
  const quota = (page) => page.getByRole('region', { name: 'GitHub API usage' })
  const admin = await visit(api, 'student-1', { period: 'thisWeek', viewport: { width: 1360, height: 1000 } })
  try {
    const { page } = admin
    await enter(page, 'dashboard')
    await bar(page, 'student-1').waitFor()
    const row = page.getByRole('row').filter({ has: bar(page, 'student-1') })
    assert.match(await row.textContent(), /#1.*7:00/)
    const teamBar = bar(page, 'student-1')
    const segments = teamBar.locator('.team-project-segment')
    const widths = await segments.evaluateAll((elements) => elements.map((element) => Number.parseFloat(element.style.width)))
    assert.equal(widths.length, 4)
    assert(Math.abs(widths.reduce((sum, width) => sum + width, 0) - 100) < 0.001)
    assert(Math.abs(widths[0] - 500 / 7) < 0.001)
    const shorter = await bar(page, 'student-2').locator('.team-project-segment')
      .evaluateAll((elements) => elements.reduce((sum, element) => sum + Number.parseFloat(element.style.width), 0))
    assert(shorter > 46 && shorter < 50, 'Non-leader bars are scaled to the leader')
    await shot(page, 'study-dashboard-project-bars')

    const beforeHover = api.calls.length
    await teamBar.hover({ position: { x: 2, y: 1 } })
    const tooltip = page.getByRole('tooltip')
    await tooltip.waitFor()
    assert.match(await tooltip.textContent(), /student-1.*Total: 07:00:00/)
    assert.deepEqual(await tooltip.getByRole('listitem').allTextContents(), [
      'Synthetic subject05:00:0071.43%', 'Archived methods01:00:0014.29%',
      'No project00:45:0010.71%', 'Removed project (removed-project)00:15:003.57%',
    ])
    assert.equal(api.calls.length, beforeHover, 'Tooltip opening uses no REST requests')
    await shot(page, 'study-dashboard-project-tooltip')
    await page.keyboard.press('Escape')
    await tooltip.waitFor({ state: 'hidden' })
    await page.keyboard.press('Tab')
    await teamBar.focus()
    await tooltip.waitFor()
    assert.equal(await teamBar.getAttribute('aria-describedby'), await tooltip.getAttribute('id'))
    await page.keyboard.press('Escape')
    await bar(page, 'student-2').hover()
    await tooltip.getByText('Synthetic subject', { exact: true }).waitFor()
    const timerProject = tooltip.getByRole('listitem').filter({ hasText: 'Synthetic subject' })
    const beforeTick = await timerProject.textContent()
    await page.clock.runFor(1700)
    assert.notEqual(await timerProject.textContent(), beforeTick, 'Active time ticks in the open tooltip')

    for (const [path, title] of [['people', 'People'], ['projects', 'Projects'], ['groups', 'Projects']]) {
      await enter(page, path)
      await heading(page, title).waitFor()
    }
    await enter(page, 'settings')
    await quota(page).getByText('847 / 5,000 requests used').waitFor()
    await quota(page).getByText('16.9% used').waitFor()
    await quota(page).getByText('4,153 remaining').waitFor()
    await shot(page, 'study-settings-github-api-usage')
    api.fail = (method, path) => method === 'GET' && /\/git\/ref\/heads\//.test(path) ? 429 : 0
    const quotaMetadata = api.rateLimit
    api.rateLimit = (method, path) => ({ ...quotaMetadata(), ...(api.fail(method, path) ? { 'retry-after': '20' } : {}) })
    await page.clock.fastForward(9_000)
    await quota(page).getByText(/secondary rate limit/).waitFor()
    assert.equal(await quota(page).getByText(/quota is exhausted/).count(), 0)
    api.fail = undefined
    api.rateLimit = quotaMetadata
  } finally {
    await admin.context.close()
  }

  const leader = await visit(api, 'student-2')
  try {
    const { page } = leader
    for (const [path, title] of [['people', 'People'], ['projects', 'Projects']]) {
      await enter(page, path)
      await heading(page, title).waitFor()
    }
    await enter(page, 'settings')
    await heading(page, 'Settings').waitFor()
    assert.equal(await quota(page).count(), 0)
  } finally {
    await leader.context.close()
  }

  const worker = await visit(api, 'student-3', { period: 'thisWeek', hasTouch: true, isMobile: true,
    viewport: { width: 390, height: 844 } })
  try {
    const { page } = worker
    await enter(page, 'people')
    for (const path of ['people', 'projects', 'groups']) {
      await enter(page, path)
      await page.waitForURL('**/#/dashboard')
      await heading(page, 'Dashboard').waitFor()
      for (const name of ['People', 'Projects']) {
        assert.equal(await page.getByRole('link', { name, exact: true }).count(), 0)
      }
    }
    await bar(page, 'student-1').tap()
    const pop = page.getByRole('tooltip')
    await pop.waitFor()
    const bounds = await pop.boundingBox()
    assert(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 390 && bounds.y + bounds.height <= 844)
    await heading(page, 'Dashboard').tap()
    await pop.waitFor({ state: 'hidden' })
    await enter(page, 'settings')
    await heading(page, 'Settings').waitFor()
    assert.equal(await quota(page).count(), 0)
    await enter(page, 'dashboard')
    await bar(page, 'student-1').waitFor()
    const frames = await page.evaluate(() => window.dashboardFrames)
    assert(frames.every(({ preset }) => preset === 'This week'), 'Saved range is restored on return')
  } finally {
    await worker.context.close()
  }

  const delayed = dashboardFixture()
  delayed.putRaw('workspace.json', JSON.stringify({ ...delayed.json('workspace.json'), timeZone: 'Pacific/Kiritimati' }))
  const pendingBlob = delayed.files.get('entries/student-12/2026-10.json').sha
  delayed.delay = (method, path) => method === 'GET' && path.endsWith(`/git/blobs/${pendingBlob}`) ? latency + 2500 : latency
  const { page, context } = await visit(delayed, 'student-1', { period: 'thisWeek' })
  try {
    await context.addInitScript((stamp) => {
      const realNow = Date.now.bind(Date)
      const offset = stamp - realNow()
      Date.now = () => realNow() + offset
    }, dashboardDate.getTime())
    await page.goto(`${origin}/#/dashboard`)
    await page.getByText('Loading study totals…').waitFor()
    assert.equal(await page.locator('.study-team-row').count(), 0)
    await page.getByRole('button', { name: /^Range: This week/ }).click()
    await button(page, 'Today').click()
    const own = page.getByRole('row').filter({ has: bar(page, 'student-1') })
    await own.getByLabel('Study time in period: 1:45', { exact: true }).waitFor()
    const frames = await page.evaluate(() => window.dashboardFrames)
    assert(frames.every(({ preset, duration }) => duration === undefined || (preset === 'Today' && duration === '1:45')))
    await page.reload()
    await page.getByRole('button', { name: /^Range: Today/ }).waitFor()
    await own.getByLabel('Study time in period: 1:45', { exact: true }).waitFor()
    const timerPath = 'timers/student-2.json'
    const description = 'Updated peer activity in the synthetic workspace'
    delayed.putRaw(timerPath, JSON.stringify({ ...delayed.json(timerPath), description }))
    await page.getByText(description, { exact: true }).waitFor({ timeout: 10_000 })
  } finally {
    await context.close()
  }
  console.log('Dashboard browser verification passed: widths, archived/removed/no-project time, keyboard, touch, no hover REST, live increments, access, quota, saved range, late history, team zone and foreground sync')
}
