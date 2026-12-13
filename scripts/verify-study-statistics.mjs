import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

const CHARTS = ['comparison', 'cumulative', 'hours', 'year', 'weekday', 'sessions']
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }

function studyGroup(api) {
  const workspace = api.json('workspace.json')
  workspace.study = {
    groups: [{ id: 'mechanics', name: 'Synthetic Mechanics', members: ['student-1'], projectIds: [] },
      { id: 'signals', name: 'Synthetic Signals', members: ['student-2'], projectIds: [] }],
    sharedProjectIds: workspace.projects.map(({ id }) => id), direct: [],
  }
  api.putRaw('workspace.json', JSON.stringify(workspace))
}

const chart = (page, id) => page.locator(`[data-study-chart="${id}"]`)

function withoutTimerPolling(calls) {
  return calls.filter((path) => !path.endsWith('/git/ref/heads/main'))
}

async function onlySyntheticScreenshots({ visit, dashboardFixture, dashboardDate, origin, screenshotDir, mobile }) {
  await mkdir(screenshotDir, { recursive: true })
  for (const [label, viewport] of [['desktop', { viewport: { width: 1440, height: 1060 } }], ...(mobile ? [['mobile', PHONE]] : [])]) {
    const api = dashboardFixture()
    const { context, page } = await visit(api, 'student-1', { ...viewport, signedOut: true,
      colorScheme: label === 'mobile' ? 'dark' : 'light', reducedMotion: 'reduce' })
    try {
      await page.clock.setFixedTime(dashboardDate)
      await page.goto(`${origin}/#/`)
      await page.getByText('Try the demo', { exact: true }).click()
      await page.getByRole('button', { name: 'No thanks', exact: true }).click()
      await page.getByRole('link', { name: 'Statistics', exact: true }).click()
      await chart(page, 'sessions').waitFor()
      await page.screenshot({ path: join(screenshotDir, `statistics-${label}.png`), fullPage: true, animations: 'disabled' })
      if (label === 'desktop') {
        for (const id of CHARTS) await chart(page, id).screenshot({ path: join(screenshotDir, `statistics-${id}.png`), animations: 'disabled' })
      }
      assert.deepEqual(api.calls, [], 'Review screenshots use the in-memory demo only')
    } finally {
      await context.close()
    }
  }
}

export async function verifyStudyStatistics({ dashboardFixture, dashboardDate, visit, origin, arrive, mobile, screenshotDir }) {
  const api = dashboardFixture()
  studyGroup(api)
  const { context, page } = await visit(api)
  try {
    await page.clock.setFixedTime(dashboardDate)
    const started = performance.now()
    await arrive(page, 'Statistics', true, api, false)
    await chart(page, 'sessions').waitFor()
    const coldAdvanced = performance.now() - started
    assert.equal(await page.getByRole('heading', { name: 'Entries', exact: true }).count(), 0)
    for (const id of CHARTS) assert.equal(await chart(page, id).count(), 1)

    const filters = page.locator('.filters')
    const group = filters.getByRole('combobox', { name: 'Study group', exact: true })
    const before = api.calls.length
    const filterMs = await group.evaluate((input) => new Promise((resolve, reject) => {
      const current = document.querySelector('[data-study-chart="comparison"] .study-period-bars li strong')
      const started = performance.now()
      const deadline = window.setTimeout(() => { observer.disconnect(); reject(new Error('Filtered study total did not render')) }, 5000)
      const observer = new MutationObserver(() => {
        if (current?.textContent !== '7:00') return
        observer.disconnect()
        window.clearTimeout(deadline)
        requestAnimationFrame(() => resolve(performance.now() - started))
      })
      observer.observe(current, { subtree: true, childList: true, characterData: true })
      input.value = 'mechanics'
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }))
    assert.deepEqual(api.calls.slice(before), [], 'A cached group filter triggers no requests')
    assert.deepEqual(await page.locator('.kpis .value').allTextContents(), ['7:00', '5', '2:20'])
    const projects = page.getByRole('region', { name: 'By project' })
    assert.equal(await projects.getByText('Historical project (removed-project)').count(), 1)
    assert.equal(await projects.getByText('Archived methods').count(), 1)
    assert.equal(await projects.getByText('No project', { exact: true }).count(), 1)
    await projects.getByRole('button', { name: 'Project', exact: true }).click()
    assert.equal(await projects.getByRole('columnheader', { name: 'Project' }).getAttribute('aria-sort'), 'ascending')

    const heatmap = chart(page, 'hours')
    const hour = heatmap.getByRole('button', { name: 'Monday 08:00–09:00' })
    const tooltipStart = api.calls.length
    await hour.hover()
    await heatmap.getByRole('status').getByText('Monday · 08:00–09:00', { exact: true }).waitFor({ timeout: 5000 })
    assert.match(await heatmap.getByRole('status').innerText(), /1:00 total/)
    await hour.focus()
    await page.keyboard.press('ArrowRight')
    await heatmap.getByRole('status').getByText('Monday · 09:00–10:00', { exact: true }).waitFor({ timeout: 5000 })
    await heatmap.getByRole('button', { name: 'Average per weekday occurrence' }).click()
    assert.equal(await heatmap.getByRole('button', { name: 'Average per weekday occurrence' }).getAttribute('aria-pressed'), 'true')
    const annual = chart(page, 'year')
    await annual.getByRole('button', { name: /Monday, October 26/ }).focus()
    await annual.getByRole('status').getByText(/Monday, October 26/).waitFor({ timeout: 5000 })
    assert.match(await annual.getByRole('status').innerText(), /3:00 tracked.*1 session/s)
    assert.match(await annual.getByRole('status').innerText(), /Synthetic subject.*3:00/)
    assert.deepEqual(api.calls.slice(tooltipStart), [], 'Chart hover, focus and presentation controls make no requests')

    await page.locator('#stats-range').click()
    await page.getByRole('button', { name: 'All time', exact: true }).click()
    assert.match(await chart(page, 'comparison').innerText(), /Select a bounded period/)
    const year = chart(page, 'year').getByRole('combobox')
    assert.equal(await year.locator('option').count(), 3)
    await year.selectOption('2025')
    assert.equal(await annual.locator('button[data-state="eligible"]').count(), 365)
    await page.locator('#stats-range').click()
    await page.getByRole('button', { name: 'This week', exact: true }).click()
    assert.equal(await page.getByRole('button', { name: 'Refresh statistics', exact: true }).count(), 1)

    await page.getByRole('button', { name: 'Export', exact: true }).click()
    const pending = page.waitForEvent('download')
    await page.getByRole('menuitem', { name: 'CSV (entries only)' }).click()
    const downloaded = await pending
    assert.match(await readFile(await downloaded.path(), 'utf8'), /Synthetic sessions/)
    console.log(JSON.stringify({ label: 'Advanced Statistics first render and cached interaction',
      coldAdvancedMs: Math.round(coldAdvanced), cachedGroupMs: Math.round(filterMs), cachedGroupRequests: 0, tooltipRequests: 0 }))
  } finally {
    await context.close()
  }

  if (mobile) {
    const mobileApi = dashboardFixture()
    const phone = await visit(mobileApi, 'student-1', { ...PHONE, colorScheme: 'dark', reducedMotion: 'reduce' })
    try {
      await phone.page.clock.setFixedTime(dashboardDate)
      await arrive(phone.page, 'Statistics', true, mobileApi, false)
      const heatmap = chart(phone.page, 'hours')
      const button = heatmap.getByRole('button', { name: 'Monday 08:00–09:00' })
      await button.waitFor()
      const before = mobileApi.calls.length
      await button.tap()
      await heatmap.getByRole('status').getByText('Monday · 08:00–09:00', { exact: true }).waitFor({ timeout: 5000 })
      assert.equal(await phone.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
      assert.deepEqual(withoutTimerPolling(mobileApi.calls.slice(before)), [])
    } finally {
      await phone.context.close()
    }
  }
  if (screenshotDir) await onlySyntheticScreenshots({ visit, dashboardFixture, dashboardDate, origin, screenshotDir, mobile })
  console.log('Advanced Statistics: scoped reports, retained project history, chart keyboard/touch, CSV and request checks passed.')
}
