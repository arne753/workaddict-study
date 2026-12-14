import assert from 'node:assert/strict'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

const MONDAY = new Date('2026-12-14T15:00:00Z')
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }
const TITLE = 'Workaddict Wrapped'

function prepare(fixture) {
  const api = fixture(MONDAY)
  const ws = api.json('workspace.json')
  ws.timeZone = 'Europe/Brussels'
  ws.projects.push({ id: 'archived-signals', name: 'Archived Signals', color: '#0e9688', archived: true })
  ws.study = {
    groups: [{ id: 'engineering', name: 'Synthetic Engineering', members: ['student-1', 'student-2'], projectIds: [] },
      { id: 'science', name: 'Synthetic Science', members: ['student-1', 'student-3'], projectIds: [] }],
    sharedProjectIds: ws.projects.map(({ id }) => id), direct: [],
  }
  api.putRaw('workspace.json', JSON.stringify(ws))
  const setDecember = (login, intervals) => {
    const path = `entries/${login}/2026-12.json`
    const template = api.json(path)[0]
    api.putRaw(path, JSON.stringify(intervals.map(([from, until, projectId], index) => {
      const start = `2026-12-${from}`, end = `2026-12-${until}`
      return { ...template, id: `wrapped-${login}-${index}`, start, end, projectId, createdAt: start, updatedAt: end }
    })))
  }
  setDecember('student-1', [
    ['06T22:30:00Z', '07T00:00:00Z', 'synthetic-subject'],
    ['07T05:30:00Z', '07T09:30:00Z', 'synthetic-subject'],
    ['11T11:00:00Z', '11T13:00:00Z', 'archived-signals'],
    ['13T21:00:00Z', '13T23:30:00Z', 'synthetic-subject'],
    ['16T08:00:00Z', '16T16:00:00Z', 'synthetic-subject'],
  ])
  setDecember('student-2', [
    ['01T08:00:00Z', '01T10:00:00Z', 'synthetic-subject'],
    ['09T09:00:00Z', '09T09:45:00Z', 'synthetic-subject'],
  ])
  setDecember('student-3', [
    ['08T08:00:00Z', '08T13:00:00Z', 'synthetic-subject'],
    ['10T09:00:00Z', '10T14:00:00Z', 'synthetic-subject'],
  ])
  return api
}

const freshButton = (page) => page.getByRole('button', { name: /Your Weekly Wrapped is here!/ })
const storyFor = (page) => page.getByRole('dialog', { name: TITLE, exact: true })

async function openAndMeasure(trigger) {
  return await trigger.evaluate((button) => new Promise((resolve, reject) => {
    const started = performance.now()
    let open
    const observer = new MutationObserver(() => {
      const dialog = document.querySelector('.wrapped-dialog[open]')
      if (!dialog) return
      open ??= performance.now() - started
      if (dialog.getAttribute('data-recap-ready') !== 'true' || !dialog.querySelector('h2')) return
      window.clearTimeout(deadline)
      observer.disconnect()
      requestAnimationFrame(() => resolve({ opensMs: Math.round(open), meaningfulMs: Math.round(performance.now() - started),
        calculationMs: Number(dialog.getAttribute('data-calculation-ms')) }))
    })
    const deadline = window.setTimeout(() => { observer.disconnect(); reject(Error('Wrapped cannot display a meaningful first slide')) }, 14_000)
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true })
    button.click()
  }))
}

async function assertPoster(path) {
  const png = await readFile(path)
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.equal(png.readUInt32BE(16), 1080)
  assert.equal(png.readUInt32BE(20), 1920)
}

async function onlySyntheticScreenshots({ fixture, visit, origin, mobile, screenshotDir }) {
  await mkdir(screenshotDir, { recursive: true })
  for (const [label, viewport] of [['desktop', { viewport: { width: 1440, height: 1060 } }], ...(mobile ? [['mobile', PHONE]] : [])]) {
    const api = fixture(MONDAY)
    const { context, page } = await visit(api, 'student-1', { ...viewport, signedOut: true, reducedMotion: 'reduce' })
    try {
      await page.addInitScript((instant) => { Date.now = () => instant }, MONDAY.getTime())
      await page.goto(`${origin}/#/`)
      await page.getByText('Try the demo', { exact: true }).click()
      await page.getByRole('button', { name: 'No thanks', exact: true }).click()
      await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
      await freshButton(page).screenshot({ path: join(screenshotDir, `wrapped-${label}-dashboard.png`), animations: 'disabled' })
      await freshButton(page).click()
      const story = storyFor(page)
      await story.waitFor()
      await page.locator('.wrapped-dialog[data-recap-ready="true"]').waitFor()
      await story.getByRole('button', { name: 'Recap archive' }).click()
      assert.equal(await story.getByRole('region', { name: 'Recap archive' }).evaluate((archive) => archive.scrollWidth <= archive.clientWidth + 1), true)
      await story.screenshot({ path: join(screenshotDir, `wrapped-${label}-archive.png`), animations: 'disabled' })
      await story.getByRole('button', { name: 'Recap archive' }).click()
      const seen = new Set()
      for (let index = 0; index < 14; index += 1) {
        const slide = await story.getAttribute('data-scene')
        assert.ok(!seen.has(slide), 'Capture each actual story scene once')
        seen.add(slide)
        await story.screenshot({ path: join(screenshotDir, `wrapped-${label}-${slide}.png`), animations: 'disabled' })
        if (slide === 'ranking') {
          const scope = story.getByRole('combobox', { name: 'Ranking scope' })
          if (await scope.locator('option').count() > 1) {
            await scope.selectOption({ index: 1 })
            await story.screenshot({ path: join(screenshotDir, `wrapped-${label}-group-ranking.png`), animations: 'disabled' })
            await scope.selectOption('')
          }
        }
        if (slide === 'summary') break
        await story.getByRole('button', { name: 'Next', exact: true }).click()
      }
      assert.ok(seen.has('awards') && seen.has('summary'), 'The demo renders an awards scene and a summary')
      if (label === 'desktop') {
        const down = story.getByRole('button', { name: 'Download image' })
        const pending = page.waitForEvent('download')
        await down.click()
        const file = await (await pending).path()
        await assertPoster(file)
        await copyFile(file, join(screenshotDir, 'wrapped-personal-story-poster.png'))
      }
      assert.deepEqual(api.calls, [], 'Review screenshots and share poster use the in-memory demo only')
    } finally { await context.close() }
  }
}

export async function verifyStudyWrapped({ fixture, visit, origin, arrive, mobile, screenshotDir }) {
  const api = prepare(fixture)
  const { context, page } = await visit(api, 'student-1', { period: 'thisMonth', reducedMotion: 'reduce' })
  try {
    await context.addInitScript(() => {
      localStorage.setItem('workaddict.timeZone', 'UTC')
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true })
      Object.defineProperty(navigator, 'share', { configurable: true, value: async (data) => {
        const [file] = data.files
        const bytes = new DataView(await file.arrayBuffer())
        window.wrappedShare = { keys: Object.keys(data).sort(), type: file.type,
          files: data.files.length, width: bytes.getUint32(16), height: bytes.getUint32(20) }
      } })
    })
    await page.addInitScript((instant) => { Date.now = () => instant }, MONDAY.getTime())
    await arrive(page, 'Dashboard', true, api, false)
    assert.match(await page.locator('.dashboard-head .range-trigger').innerText(), /This month/)
    assert.match(await freshButton(page).innerText(), /New/)
    const first = api.calls.length
    const cached = await openAndMeasure(freshButton(page))
    assert.deepEqual(api.calls.slice(first), [], 'Opening a cached recap does not fetch story data')
    const story = storyFor(page)
    assert.equal(Number(await story.getAttribute('data-week-start')), Date.parse('2026-12-06T23:00:00Z'), 'Use the workspace Monday, not the device Monday')
    assert.equal(Number(await story.getAttribute('data-week-end')), Date.parse('2026-12-13T23:00:00Z'))
    assert.match(await story.getByRole('heading', { level: 2 }).innerText(), /student-1/)
    assert.match(await story.innerText(), /Week 50 · 2026.*Dec 7, 2026.*Dec 13, 2026/is)
    await page.keyboard.press('ArrowRight')
    assert.equal(await story.getAttribute('data-scene'), 'total')
    assert.match(await story.innerText(), /9:00/)
    await page.keyboard.press('ArrowRight')
    assert.equal(await story.getAttribute('data-scene'), 'comparison')
    await story.getByRole('button', { name: 'Next', exact: true }).click()
    assert.match(await story.innerText(), /Archived Signals/)
    for (let index = 0; index < 12 && await story.getAttribute('data-scene') !== 'summary'; index += 1) {
      await story.getByRole('button', { name: 'Next', exact: true }).click()
      if (await story.getAttribute('data-scene') === 'ranking') {
        const group = story.getByRole('combobox', { name: 'Ranking scope' })
        assert.equal(await group.locator('option').count(), 3)
        const rankRequests = api.calls.length
        await group.selectOption('engineering')
        await story.getByText(/Previously #2 · now #1/).waitFor()
        const timeline = story.getByRole('list', { name: 'Past weeks in which you ranked' })
        assert.match(await timeline.locator('li').nth(-2).innerText(), /#2/)
        await group.selectOption('science')
        await story.getByText(/Previously #1 · now #2/).waitFor()
        assert.match(await timeline.locator('li').nth(-2).innerText(), /#1/)
        assert.match(await story.innerText(), /current membership/)
        assert.ok(!api.calls.slice(rankRequests).some((call) => /\/git\/(?:blobs|trees)\//.test(call)), 'Switching ranking scopes makes no history requests')
      }
      if (await story.getAttribute('data-scene') === 'awards') {
        assert.match(await story.innerText(), /0:00 → 10:00 · New activity/)
      }
    }
    await story.getByRole('button', { name: 'Share recap' }).click()
    await page.waitForFunction(() => window.wrappedShare)
    assert.deepEqual(await page.evaluate(() => window.wrappedShare), { keys: ['files', 'title'], files: 1,
      type: 'image/png', width: 1080, height: 1920 })
    await story.getByRole('button', { name: 'Recap archive' }).click()
    await story.getByRole('button', { name: 'Older week' }).click()
    assert.match(await story.innerText(), /Week 49 · 2026/i)
    await page.keyboard.press('Escape')
    await story.waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('wrapped-entry')), true)
    assert.match(await page.locator('.dashboard-head .range-trigger').innerText(), /This month/)
    assert.ok(api.calls.slice(first).every((call) => call.startsWith('GET ')), 'Wrapped has no timer mutations')
    await page.reload()
    await page.getByRole('button', { name: 'Your Weekly Recap', exact: true }).waitFor()
    console.log(JSON.stringify({ label: 'Wrapped cached history', ...cached, workspaceRequests: 0 }))
  } finally { await context.close() }

  const release = Date.parse('2026-12-14T06:00:00Z')
  const scheduledApi = prepare(fixture)
  const scheduled = await visit(scheduledApi, 'student-1', { reducedMotion: 'reduce' })
  try {
    await scheduled.page.addInitScript((instant) => {
      let now = instant
      Date.now = () => now
      window.setWrappedTestTime = (time) => { now = time }
    }, release - 1_000)
    await arrive(scheduled.page, 'Dashboard', true, scheduledApi, false)
    await openAndMeasure(freshButton(scheduled.page))
    const story = storyFor(scheduled.page)
    assert.equal(Number(await story.getAttribute('data-week-start')), Date.parse('2026-11-29T23:00:00Z'))
    await story.getByRole('button', { name: 'Recap archive' }).click()
    const archive = story.getByRole('region', { name: 'Recap archive' })
    const releasedDates = /Dec 7, 2026.+Dec 13, 2026/
    assert.ok((await archive.getByRole('option').allTextContents()).every((option) => !releasedDates.test(option)),
      'Before 07:00 even the archive must not offer the new week')
    await scheduled.page.keyboard.press('Escape')
    await story.waitFor({ state: 'hidden' })
    const replay = scheduled.page.getByRole('button', { name: 'Your Weekly Recap', exact: true })
    await replay.waitFor()
    await scheduled.page.evaluate((instant) => window.setWrappedTestTime(instant), release - 1)
    assert.equal(await replay.isVisible(), true, 'Keep the earlier recap until exactly 07:00')
    await scheduled.page.evaluate((instant) => window.setWrappedTestTime(instant), release)
    await freshButton(scheduled.page).waitFor()
    await openAndMeasure(freshButton(scheduled.page))
    assert.equal(Number(await story.getAttribute('data-week-start')), Date.parse('2026-12-06T23:00:00Z'))
    await story.getByRole('button', { name: 'Recap archive' }).click()
    assert.match(await archive.getByRole('option').first().textContent(), releasedDates)
    await scheduled.page.keyboard.press('Escape')
    await story.waitFor({ state: 'hidden' })
    await replay.waitFor()
    await scheduled.page.evaluate((instant) => {
      window.setWrappedTestTime(instant)
      window.dispatchEvent(new Event('pageshow'))
    }, Date.parse('2026-12-21T06:05:00Z'))
    await freshButton(scheduled.page).waitFor()
  } finally { await scheduled.context.close() }

  const late = prepare(fixture)
  const delayedBlob = late.files.get('entries/student-12/2026-12.json').sha
  late.delay = (method, path) => method === 'GET' && path.endsWith(delayedBlob) ? 2500 : 25
  const cold = await visit(late, 'student-1', { ...(mobile ? PHONE : {}), reducedMotion: 'reduce' })
  try {
    await cold.page.addInitScript((instant) => { Date.now = () => instant }, MONDAY.getTime())
    await cold.page.goto(`${origin}/#/dashboard`)
    await freshButton(cold.page).waitFor()
    const timings = await openAndMeasure(freshButton(cold.page))
    const story = storyFor(cold.page)
    assert.equal(late.calls.filter((path) => path.endsWith(delayedBlob)).length, 1, 'Wrapped shares the pending Dashboard history request')
    if (mobile) {
      await story.locator('.wrapped-stage').evaluate((element) => {
        const start = new Event('touchstart', { bubbles: true })
        Object.defineProperty(start, 'touches', { value: [{ clientX: 285, clientY: 235 }] })
        element.dispatchEvent(start)
        const end = new Event('touchend', { bubbles: true })
        Object.defineProperty(end, 'changedTouches', { value: [{ clientX: 130, clientY: 240 }] })
        element.dispatchEvent(end)
      })
      assert.equal(await story.getAttribute('data-scene'), 'total')
    }
    console.log(JSON.stringify({ label: 'Wrapped waiting for existing shared history', ...timings,
      historyWaitAndPaintMs: Math.max(0, timings.meaningfulMs - timings.opensMs - timings.calculationMs) }))
  } finally { await cold.context.close() }

  const reconciling = prepare(fixture)
  const tracking = {
    id: 'synthetic-cross-week', login: 'student-3', start: '2026-12-13T20:00:00Z',
    projectId: 'synthetic-subject', description: 'Synthetic cross-week session', tagIds: [],
  }
  const timerPath = `timers/${tracking.login}.json`
  const historyPath = `entries/${tracking.login}/2026-12.json`
  reconciling.putRaw(timerPath, 'null')
  const idleTimer = reconciling.files.get(timerPath)
  const remote = await visit(reconciling)
  try {
    await remote.page.clock.install({ time: MONDAY })
    await arrive(remote.page, 'Dashboard', true, reconciling, false)
    const member = (running) => remote.page.locator(`.study-team-row${running ? '[data-running]' : ':not([data-running])'}`)
      .filter({ has: remote.page.getByText(tracking.login, { exact: true }) })
    const recap = (state) => remote.page.locator(`.wrapped-dialog[data-recap-availability="${state}"]`)
    await member(false).waitFor()
    await freshButton(remote.page).click()
    await recap('ready').waitFor()
    reconciling.putRaw(timerPath, JSON.stringify(tracking))
    const activeTree = `/git/trees/${reconciling.head}`
    reconciling.delay = (method, path) => method === 'GET' && path.endsWith(activeTree) ? 12000 : 25
    await remote.page.clock.fastForward(8300)
    await member(true).waitFor()
    await recap('provisional').waitFor()
    const end = '2026-12-14T01:00:00Z'
    reconciling.files.set(timerPath, idleTimer)
    reconciling.putRaw(historyPath, JSON.stringify([...reconciling.json(historyPath),
      { ...tracking, end, createdAt: tracking.start, updatedAt: end }]))
    const historyBlob = reconciling.files.get(historyPath).sha
    reconciling.delay = (method, path) => method === 'GET' && path.endsWith(historyBlob) ? 3200 : 25
    await remote.page.clock.fastForward(8300)
    await member(false).waitFor()
    await recap('provisional').waitFor()
    await remote.page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await storyFor(remote.page).getAttribute('data-recap-availability'), 'provisional',
      'Returning to an identical idle timer blob must not verify history from before the crossing timer stopped')
    await recap('ready').waitFor()
    assert.ok(reconciling.calls.some((path) => path.endsWith(historyBlob)), 'The reconciliation uses the existing history refresh')
  } finally { await remote.context.close() }

  if (screenshotDir) await onlySyntheticScreenshots({ fixture, visit, origin, mobile, screenshotDir })
  console.log('Weekly Wrapped: Monday release, shared history, archive, navigation and seen-state checks passed.')
}
