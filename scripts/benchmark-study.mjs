import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { gzipSync } from 'node:zlib'
import { createServer, preview } from 'vite'
import { verifyStudyBrowser, verifyStudyTimerStop } from './verify-study-browser.mjs'
import { verifyStudyDashboard } from './verify-study-dashboard.mjs'
import { verifyStudyMobile } from './verify-study-mobile.mjs'
import { verifyBulkProjects } from './verify-bulk-projects.mjs'
import { verifyStudyStatistics } from './verify-study-statistics.mjs'
import { verifyStudyRoutine, verifyStudyAwardLatency, verifyStudyTrophyStability, verifyStudyWrapped, verifyStudyWrappedRelease } from './verify-study-wrapped.mjs'
import { verifyWrappedTracking } from './verify-study-wrapped-tracking.mjs'
import { verifyStudyDiagnostics } from './verify-study-diagnostics.mjs'
import { verifyStudyRestart } from './verify-study-restart.mjs'
import { verifyStudyCacheIsolation } from './verify-study-cache-isolation.mjs'
import { verifyStudyStress } from './verify-study-stress.mjs'

const require = createRequire(import.meta.url)
const browsers = require(process.env.STUDY_PLAYWRIGHT_MODULE || 'playwright')
const verifyBrowser = process.argv.includes('--verify-browser')
const engine = process.env.STUDY_BROWSER || (verifyBrowser ? 'webkit' : 'chromium')
assert(['webkit', 'chromium', 'firefox', 'edge'].includes(engine))
const samples = Number(process.env.STUDY_BENCH_SAMPLES || 3)
const latency = Number(process.env.STUDY_BENCH_LATENCY || 25)
const stress = process.env.STUDY_BENCH_STRESS === '1'
const verifyCacheScope = process.env.STUDY_BENCH_CACHE_SCOPE === '1'
const members = 12
const months = stress ? 25 : 24
const archiveEntries = stress ? 175 : 40
const currentEntries = 40
const now = new Date()
const dashboardDate = new Date('2026-10-28T15:00:00Z')
const projectId = 'synthetic-subject'
const pathForTimer = 'timers/student-1.json'
const githubOrigin = 'https://api.github.com'
assert(Number.isInteger(samples) && samples > 0 && latency >= 0)

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const loader = await createServer({ server: { middlewareMode: true, watch: null }, appType: 'custom' })
let server, browser
try {
  const { FakeGitHub } = await loader.ssrLoadModule('/src/storage/github/fakeGitHub.ts')
  server = await preview({ preview: { host: '127.0.0.1', port: 4195, open: false } })
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  const browserType = browsers[engine === 'edge' ? 'chromium' : engine]
  const browserOptions = engine === 'edge' ? { channel: 'msedge' }
    : { executablePath: engine === 'chromium' ? process.env.STUDY_CHROME_PATH : undefined }
  browser = await browserType.launch(browserOptions)
  const fixtureLabel = verifyCacheScope ? 'two synthetic private repositories, two accounts and four history files per repository' :
    `${members} members × ${months} months, ${archiveEntries} entries per archived month and ${currentEntries} in the current month per member`
  console.log(verifyBrowser ? `${engine} ${browser.version()}; synthetic workspace` :
    `${engine} ${browser.version()}; simulated ${latency}ms per REST request; ${verifyCacheScope ? '' : `${samples} sample(s); `}${fixtureLabel}`)

  const routes = {
    Tracker: ['', '.entry, .entry-group-toggle'],
    Dashboard: ['dashboard', '.team-sync[data-live]'],
    Calendar: ['calendar', '.calendar-session'],
    Statistics: ['stats', '.kpis'],
    Projects: ['projects', 'h1'],
    People: ['people', 'h1'],
    Settings: ['settings', 'h1'],
  }
  const measurements = new Map()
  function record(label, started, api, previous, localMs) {
    const calls = api.calls.slice(previous)
    const values = measurements.get(label) ?? []
    values.push({ ms: performance.now() - started, localMs, requests: calls.length,
      blobs: calls.filter((path) => path.includes('/git/blobs/')).length })
    measurements.set(label, values)
  }

  function fixture(at = now) {
    const api = new FakeGitHub('synthetic', 'study-benchmark')
    api.calls = []
    api.callTimes = []
    const project = { id: projectId, name: 'Synthetic subject', color: '#4f46e5', archived: false }
    api.putRaw('tracker.json', JSON.stringify({ schemaVersion: 1, createdAt: at.toISOString() }))
    api.putRaw('workspace.json', JSON.stringify({ projects: [project], tags: [], timeZone: 'UTC' }))
    for (let user = 1; user <= members; user++) {
      const login = `student-${user}`
      api.users[`local-benchmark-${login}`] = login
      for (let age = 0; age < months; age++) {
        const month = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - age, 1))
        const monthKey = month.toISOString().slice(0, 7)
        const entries = Array.from({ length: age === 0 ? currentEntries : archiveEntries }, (_, index) => {
          const date = age === 0 && index < 6 ? at.getTime() - (index + 2) * 3_600_000 :
            Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1 + index % 20, 7 + index % 12)
          const start = new Date(Math.max(date, month.getTime())).toISOString()
          const end = new Date(Date.parse(start) + 1_800_000).toISOString()
          return { id: `${login}-${age}-${index}`, login, description: `Synthetic session ${index}`,
            projectId, tagIds: [], start, end, createdAt: start, updatedAt: end }
        })
        api.putRaw(`entries/${login}/${monthKey}.json`, JSON.stringify(entries))
      }
      if (user > 1 && user <= 7) api.putRaw(`timers/${login}.json`, JSON.stringify({
        id: `running-${user}`, login, start: new Date(at.getTime() - user * 600_000).toISOString(),
        description: 'Synthetic running session', projectId, tagIds: [],
      }))
    }
    return api
  }

  function dashboardFixture() {
    const api = fixture(dashboardDate)
    const workspace = api.json('workspace.json')
    workspace.projects.push({ id: 'archived-methods', name: 'Archived methods', color: '#0e9688', archived: true })
    api.putRaw('workspace.json', JSON.stringify(workspace))
    for (const [login, times] of [['student-1', [
      ['26T08:00:00Z', '26T11:00:00Z', projectId],
      ['27T09:00:00Z', '27T10:00:00Z', 'archived-methods'],
      ['27T10:00:00Z', '27T10:15:00Z', 'removed-project'],
      ['28T09:00:00Z', '28T11:00:00Z', projectId],
      ['28T11:00:00Z', '28T11:45:00Z', null],
    ]], ['student-2', [
      ['26T11:00:00Z', '26T12:30:00Z', 'archived-methods'],
      ['28T11:00:00Z', '28T12:30:00Z', null],
    ]]]) {
      const path = `entries/${login}/2026-10.json`
      const unaffected = api.json(path).slice(times.length + 6)
      const entries = times.map(([startTime, endTime, projectId], index) => {
        const start = `2026-10-${startTime}`, end = `2026-10-${endTime}`
        return { id: `${login}-dashboard-${index}`, login, description: 'Synthetic sessions', projectId,
          tagIds: [], start, end, createdAt: start, updatedAt: end }
      })
      api.putRaw(path, JSON.stringify([...unaffected, ...entries]))
    }
    return api
  }

  async function visit(api, login = 'student-1', { period, signedOut = false, seedOnce = false, browserContext, ...contextOptions } = {}) {
    const context = browserContext ?? await browser.newContext({ timezoneId: 'UTC', locale: 'en-US', serviceWorkers: 'block', ...contextOptions })
    await context.addInitScript(({ login, period, signedOut, seedOnce }) => {
      const loginSeeded = 'study-browser-login-seeded'
      if (!signedOut && !(seedOnce && localStorage.getItem(loginSeeded))) {
        sessionStorage.setItem('workaddict.session', JSON.stringify({
          mode: 'github', repo: 'synthetic/study-benchmark', branch: 'main', token: `local-benchmark-${login}`,
        }))
        if (seedOnce) localStorage.setItem(loginSeeded, '1')
      }
      const periodKey = `workaddict.dashboard-period:${JSON.stringify(['synthetic/study-benchmark', 'main', login])}`
      if (period && localStorage.getItem(periodKey) === null) {
        localStorage.setItem(periodKey, JSON.stringify(typeof period === 'string' ? { preset: period } : period))
      }
      window.dashboardFrames = []
      new MutationObserver(() => {
        const preset = document.querySelector('.dashboard-head .range-trigger strong')?.textContent
        if (!preset) return
        const rows = [...document.querySelectorAll('.team-now tbody .study-team-row')]
        const own = rows.find((row) => row.querySelector('.team-login')?.textContent === login)
        const duration = own?.querySelector('.team-today-cell > span')?.textContent
        const previous = window.dashboardFrames.at(-1)
        if (previous?.preset !== preset || previous?.duration !== duration) {
          window.dashboardFrames.push({ preset, duration, ms: performance.now() })
        }
      }).observe(document, { childList: true, subtree: true, characterData: true })
    }, { login, period, signedOut, seedOnce })
    await context.route('**/*', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin === origin) return route.continue()
      if (url.origin !== githubOrigin) return route.abort()
      const method = request.method()
      const headers = request.headers()
      const cors = { 'access-control-allow-origin': '*',
        'access-control-expose-headers': 'etag, retry-after, x-ratelimit-limit, x-ratelimit-used, x-ratelimit-remaining, x-ratelimit-reset, x-ratelimit-resource',
        'access-control-allow-methods': 'GET,PUT,POST,PATCH,OPTIONS', 'access-control-allow-headers': '*' }
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
      const path = `${method} ${url.pathname}`
      const repository = api.selectRepository?.(url.pathname) ?? api
      api.calls.push(path)
      api.callTimes.push(performance.now())
      if (repository.stall?.(method, url.pathname)) return
      await repository.waitForRequest?.(method, url.pathname)
      await pause(repository.delay?.(method, url.pathname) ?? latency)
      const failure = repository.fail?.(method, url.pathname, headers)
      const meta = { ...cors, ...repository.rateLimit?.(method, url.pathname) }
      if (failure) return route.fulfill({ status: failure, headers: meta,
        json: { message: failure === 429 ? 'Simulated secondary rate limit' : 'Simulated failure' } })
      const etag = method === 'GET' && /\/git\/ref\/heads\//.test(url.pathname) ? `"${repository.head}"` : undefined
      if ((engine === 'chromium' || engine === 'edge') && etag && headers['if-none-match'] === etag) {
        return route.fulfill({ status: 304, headers: { ...meta, etag } })
      }
      const response = await repository.fetch(url.href, { method, headers, body: request.postData() ?? undefined })
      return route.fulfill({ status: response.status, headers: { ...meta,
        ...(etag ? { etag } : {}), 'content-type': 'application/json' }, body: await response.text() })
    })
    return { context, page: await context.newPage() }
  }

  async function arrived(page, name, cold, api, recordResult = true) {
    const [hash, selector] = routes[name]
    const previous = api.calls.length
    const started = performance.now()
    if (cold) await page.goto(`${origin}/#/${hash}`)
    else await page.evaluate((hash) => { location.hash = `/${hash}` }, hash)
    await page.waitForURL(`**/#/${hash}`)
    await page.locator(selector).first().waitFor({ timeout: 15_000 })
    if (recordResult) record(`${cold ? 'cold' : 'warm'} ${name}`, started, api, previous)
  }

  const until = async (condition, label) => {
    for (let attempt = 0; attempt < 400; attempt++) {
      if (condition()) return
      await pause(15)
    }
    assert.fail(label)
  }

  const runRestart = async (repetitions, expectCache) => {
    const diskLimits = expectCache ? await loader.ssrLoadModule('/src/features/profiles/privateStudyCacheDb.ts') : undefined
    await verifyStudyRestart({ dashboardFixture, dashboardDate, visit, origin, samples: repetitions, diskLimits,
      launch: (profile) => browserType.launchPersistentContext(profile,
        { ...browserOptions, timezoneId: 'UTC', locale: 'en-US', serviceWorkers: 'block' }) })
  }

  if (process.argv.includes('--verify-timer-stop')) {
    await verifyStudyTimerStop({ dashboardFixture, visit, origin, until })
  } else if (process.env.STUDY_MOBILE_MATRIX === '1') {
    const device = browsers.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7']
    await verifyStudyMobile({ FakeGitHub, visit, origin, device })
  } else if (verifyCacheScope) {
    await verifyStudyCacheIsolation({ FakeGitHub, visit, origin, dashboardDate })
  } else if (process.env.STUDY_BENCH_RESTART === '1') {
    await runRestart(samples, process.env.STUDY_BENCH_EXPECT_CACHE === '1')
  } else if (process.env.STUDY_BENCH_TROPHY_STABILITY === '1') {
    await verifyStudyTrophyStability({ fixture, visit, arrive: arrived })
  } else if (process.env.STUDY_BENCH_AWARD_LATENCY) {
    await verifyStudyAwardLatency({ fixture, visit, arrive: arrived, until, benchmark: true,
      baseline: process.env.STUDY_BENCH_AWARD_LATENCY === 'baseline' })
  } else if (process.argv.includes('--verify-study-routine')) {
    await verifyStudyRoutine({ fixture, visit, arrive: arrived })
  } else if (process.env.STUDY_BENCH_WRAPPED_RELEASE === '1') {
    await verifyStudyAwardLatency({ fixture, visit, arrive: arrived, until })
    await verifyStudyTrophyStability({ fixture, visit, arrive: arrived })
    await verifyStudyWrappedRelease({ fixture, visit, arrive: arrived })
    await verifyWrappedTracking({ FakeGitHub, visit, origin, arrive: arrived, until })
  } else if (verifyBrowser) {
    const { GITHUB_READ_TIMEOUT_MS } = await loader.ssrLoadModule('/src/storage/github/client.ts')
    await verifyStudyBrowser({ dashboardFixture, dashboardDate, visit, origin, until, readTimeout: GITHUB_READ_TIMEOUT_MS,
      mobile: engine === 'webkit' ? browsers.devices['iPhone 13'] : undefined })
    await verifyStudyStatistics({ dashboardFixture, dashboardDate, visit, origin, arrive: arrived,
      mobile: engine !== 'firefox', samples, screenshotDir: process.env.STUDY_SCREENSHOT_DIR })
    await verifyStudyWrapped({ fixture, visit, origin, arrive: arrived, mobile: engine !== 'firefox',
      screenshotDir: process.env.STUDY_WRAPPED_SCREENSHOT_DIR })
    await verifyWrappedTracking({ FakeGitHub, visit, origin, arrive: arrived, until })
    await verifyStudyDiagnostics({ dashboardFixture, dashboardDate, visit, origin, arrive: arrived,
      screenshotDir: process.env.STUDY_DIAGNOSTICS_SCREENSHOT_DIR })
    await runRestart(2, true)
    await verifyStudyCacheIsolation({ FakeGitHub, visit, origin, dashboardDate })
  } else if (process.env.STUDY_BENCH_DIAGNOSTICS === '1') {
    await verifyStudyDiagnostics({ dashboardFixture, dashboardDate, visit, origin, arrive: arrived,
      screenshotDir: process.env.STUDY_DIAGNOSTICS_SCREENSHOT_DIR })
  } else if (process.env.STUDY_BENCH_WRAPPED === '1') {
    await verifyStudyWrapped({ fixture, visit, origin, arrive: arrived, mobile: engine !== 'firefox',
      screenshotDir: process.env.STUDY_WRAPPED_SCREENSHOT_DIR })
  } else if (process.env.STUDY_BENCH_WRAPPED_TRACKING === '1') {
    await verifyWrappedTracking({ FakeGitHub, visit, origin, arrive: arrived, until })
  } else if (process.env.STUDY_BENCH_STATISTICS === '1') {
    await verifyStudyStatistics({ dashboardFixture, dashboardDate, visit, origin, arrive: arrived,
      mobile: engine !== 'firefox', samples, screenshotDir: process.env.STUDY_SCREENSHOT_DIR })
  } else if (stress) {
    await verifyStudyStress({ fixture, at: dashboardDate, visit, origin, samples })
  } else if (process.env.STUDY_BENCH_BULK === '1') {
    await verifyBulkProjects({ fixture, visit, origin, arrive: arrived })
  } else if (process.env.STUDY_BENCH_DASHBOARD === 'stats-warm') {
    const api = dashboardFixture()
    const { context, page } = await visit(api)
    try {
      await page.clock.install({ time: dashboardDate })
      const start = performance.now()
      await arrived(page, 'Dashboard', true, api, false)
      await arrived(page, 'Settings', false, api, false)
      await pause(Math.max(0, 6_700 - (performance.now() - start)))
      await arrived(page, 'Statistics', false, api)
      const idle = performance.now(), before = api.calls.length
      await pause(35_000)
      record('warm Statistics idle (35 seconds)', idle, api, before)
      console.log(JSON.stringify({ label: 'warm Statistics request offsets (ms)', offsets: api.callTimes.slice(before)
        .map((time, index) => ({ ms: Math.round(time - idle), path: api.calls[before + index] })) }))
      const refresh = page.getByRole('button', { name: 'Refresh statistics', exact: true })
      if (await refresh.count()) {
        await pause(2_050)
        const previous = api.calls.length
        await refresh.click()
        await until(() => api.calls.length > previous, 'Manual Statistics refresh sends a request')
      }
    } finally {
      await context.close()
    }
  } else if (process.env.STUDY_BENCH_DASHBOARD === '1') {
    let incorrect = 0
    for (let sample = 0; sample < samples; sample++) {
      const api = dashboardFixture()
      const lateBlob = api.files.get('entries/student-12/2026-10.json').sha
      api.delay = (method, path) => method === 'GET' && path.endsWith(`/git/blobs/${lateBlob}`) ? latency + 1_500 : latency
      const { context, page } = await visit(api, 'student-1', { period: 'thisWeek' })
      try {
        await page.clock.install({ time: dashboardDate })
        const correct = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: /student-1\b/ }) })
          .getByLabel('Study time in period: 7:00', { exact: true })
        const cold = performance.now()
        await page.goto(`${origin}/#/dashboard`)
        await correct.waitFor({ timeout: 15_000 }).catch(async (error) => {
          console.log(JSON.stringify({ frames: await page.evaluate(() => window.dashboardFrames), requests: api.calls.length }))
          throw error
        })
        record('saved week, first correct (cold)', cold, api, 0)
        const frames = await page.evaluate(() => window.dashboardFrames)
        incorrect += frames.filter(({ preset, duration }) => preset !== 'This week' || (duration && duration !== '7:00')).length
        console.log(JSON.stringify({ label: 'cold frames', frames }))
        await arrived(page, 'Settings', false, api, false)
        await page.evaluate(() => { window.dashboardFrames = [] })
        const previous = api.calls.length, warm = performance.now()
        await page.evaluate(() => { location.hash = '/dashboard' })
        await correct.waitFor()
        record('saved week, first correct (warm)', warm, api, previous)
        const warmFrames = await page.evaluate(() => window.dashboardFrames)
        assert.equal(warmFrames[0]?.duration, '7:00')
        console.log(JSON.stringify({ label: 'warm frames', frames: warmFrames }))
      } finally {
        await context.close()
      }
    }
    if (process.env.STUDY_BENCH_EXPECT_STABLE === '1') assert.equal(incorrect, 0, 'No incorrect cold Dashboard frames')

    const api = dashboardFixture()
    const { context, page } = await visit(api)
    try {
      await page.clock.install({ time: dashboardDate })
      await arrived(page, 'Statistics', true, api)
      await pause(500)
      const previous = api.calls.length, started = performance.now()
      await page.locator('#stats-range').click()
      await page.getByRole('button', { name: 'This week', exact: true }).click()
      await page.locator('#stats-range').click()
      await page.getByRole('button', { name: 'This year', exact: true }).click()
      await pause(300)
      record('statistics range changes', started, api, previous)
      assert.equal(api.calls.length, previous, 'Cached Statistics filters are local')
      const beforeIdle = api.calls.length, idle = performance.now()
      await pause(35_000)
      record('statistics idle (35 seconds)', idle, api, beforeIdle)
      console.log(JSON.stringify({ label: 'statistics idle REST paths', paths: api.calls.slice(beforeIdle) }))
      const beforeFilters = api.calls.length, filtering = performance.now()
      const filters = page.locator('.filters')
      await filters.getByRole('button', { name: 'Members', exact: true }).click()
      await page.getByRole('checkbox', { name: 'student-12', exact: true }).uncheck()
      await filters.getByRole('button', { name: 'Projects', exact: true }).click()
      await page.getByRole('checkbox', { name: 'Archived methods', exact: true }).uncheck()
      record('statistics member and project filters', filtering, api, beforeFilters)
      assert.equal(api.calls.length, beforeFilters, 'Changing members and projects uses cached history')
    } finally {
      await context.close()
    }
  } else if (process.env.STUDY_BENCH_DASHBOARD_VERIFY !== 'only') for (let sample = 0; sample < samples; sample++) {
    for (const name of ['Tracker', 'Dashboard', 'Calendar', 'Statistics']) {
      const api = fixture()
      const { context, page } = await visit(api)
      await arrived(page, name, true, api)
      await context.close()
    }
    const api = fixture()
    api.admins.add('student-1')
    const { context, page } = await visit(api)
    try {
      await arrived(page, 'Dashboard', true, api, false)
      for (const name of ['Tracker', 'Calendar', 'Statistics', 'Projects', 'People', 'Settings', 'Dashboard', 'Tracker']) {
        await arrived(page, name, false, api)
      }
      const input = page.locator('.timer-bar .desc-input')
      const start = page.locator('.timer-bar button.btn-primary').first()
      const stop = page.locator('.timer-bar button.btn-danger').last()
      await input.fill('Start benchmark')
      const starting = performance.now(), beforeStart = api.calls.length
      await start.click()
      await stop.waitFor({ timeout: 10_000 })
      const startFeedback = performance.now() - starting
      await until(() => api.json(pathForTimer)?.description === 'Start benchmark', 'timer start')
      record('start commit', starting, api, beforeStart, startFeedback)

      await input.fill('Updated benchmark')
      const saving = performance.now(), beforeSave = api.calls.length
      await input.press('Enter')
      await until(() => api.json(pathForTimer)?.description === 'Updated benchmark', 'description commit')
      record('description commit', saving, api, beforeSave)

      const timerId = api.json(pathForTimer).id
      const stopping = performance.now(), beforeStop = api.calls.length
      await stop.click()
      await start.waitFor({ timeout: 10_000 })
      const stopFeedback = performance.now() - stopping
      const month = new Date().toISOString().slice(0, 7)
      await until(() => api.json(`entries/student-1/${month}.json`)?.some((entry) => entry.id === timerId &&
        entry.description === 'Updated benchmark'), 'timer stop saved exactly the intended entry')
      record('stop commit', stopping, api, beforeStop, stopFeedback)
    } finally {
      await context.close()
    }
  }

  if (process.env.STUDY_BENCH_DASHBOARD_VERIFY) {
    await verifyStudyDashboard({ dashboardFixture, dashboardDate, visit, origin, latency })
  }
  if (process.env.STUDY_BENCH_VERIFY === '1') {
    const api = fixture()
    api.admins.add('student-1')
    const editor = await visit(api)
    const viewer = await visit(api, 'student-2')
    try {
      const month = now.toISOString().slice(0, 7)
      const own = `entries/student-1/${month}.json`
      const timerPuts = () => api.calls.filter((call) => call === 'PUT /repos/synthetic/study-benchmark/contents/timers/student-1.json').length
      const timerHas = (value) => until(() => api.json(pathForTimer)?.description === value, 'running description saved')
      const button = (page, name) => page.getByRole('button', { name, exact: true })
      const input = editor.page.locator('.timer-bar .desc-input')
      await arrived(editor.page, 'Tracker', true, api, false)
      await arrived(viewer.page, 'Dashboard', true, api, false)
      await input.fill('Start verification')
      await button(editor.page, 'Start').click()
      await timerHas('Start verification')
      const initialWrites = timerPuts()
      await input.fill('Discard my draft')
      await input.press('Escape')
      await input.press('Tab')
      assert.equal(timerPuts(), initialWrites)
      await input.fill('Confirmed by Enter')
      await input.press('Enter')
      await input.press('Tab')
      await timerHas('Confirmed by Enter')
      assert.equal(timerPuts(), initialWrites + 1)
      await input.fill('Confirmed by Tab')
      await input.press('Tab')
      await timerHas('Confirmed by Tab')
      assert.equal(timerPuts(), initialWrites + 2)

      await arrived(editor.page, 'Dashboard', false, api, false)
      await button(editor.page, 'Edit description').click()
      const dashboard = editor.page.getByRole('textbox', { name: 'Edit description' })
      await dashboard.fill('Confirmed by clicking away')
      await editor.page.getByRole('heading', { name: 'Dashboard', exact: true }).click()
      await timerHas('Confirmed by clicking away')
      await viewer.page.getByText('Confirmed by clicking away', { exact: true }).waitFor({ timeout: 12_000 })
      const peerRow = viewer.page.getByRole('row').filter({ has: viewer.page.getByText('student-1', { exact: true }) })
      assert.equal(await button(peerRow, 'Edit description').count(), 0)
      await button(editor.page, 'Edit description').click()
      api.fail = (method, path) => method === 'PUT' && path.endsWith('/' + pathForTimer) ? 503 : 0
      await dashboard.fill('Preserved on failure')
      await dashboard.press('Enter')
      await editor.page.getByText(/Press Enter to retry/).waitFor()
      assert.equal(await dashboard.inputValue(), 'Preserved on failure')
      assert.equal(api.json(pathForTimer).description, 'Confirmed by clicking away')
      api.fail = undefined
      await dashboard.press('Enter')
      await timerHas('Preserved on failure')

      await arrived(editor.page, 'Tracker', false, api, false)
      const timerId = api.json(pathForTimer).id
      api.delay = (method, path) => method === 'PUT' && path.endsWith('/' + pathForTimer) ? 650 : latency
      await input.fill('Slow older update')
      await input.press('Enter')
      await input.fill('Latest before Stop')
      api.beforeRefUpdate = () => {
        api.beforeRefUpdate = null
        const path = 'timers/student-7.json'
        api.putRaw(path, JSON.stringify({ ...api.json(path), description: 'Concurrent peer activity' }))
      }
      await button(editor.page.locator('.timer-bar'), 'Stop').click()
      await until(() => api.json(own)?.some((entry) => entry.id === timerId && entry.description === 'Latest before Stop'), 'guarded stop with latest draft')
      assert.equal(api.json(own).filter((entry) => entry.id === timerId).length, 1)
      assert.equal(api.json('timers/student-7.json').description, 'Concurrent peer activity')
      await editor.page.reload()
      const entry = editor.page.locator('.entry-desc.inline-edit').filter({ hasText: 'Latest before Stop' })
      await entry.click()
      const completed = editor.page.getByRole('textbox', { name: 'Edit description' })
      await completed.fill('Updated completed session')
      await completed.press('Tab')
      await until(() => api.json(own)?.some((item) => item.id === timerId && item.description === 'Updated completed session'), 'completed entry autosaved')
      await editor.page.reload()
      await editor.page.getByText('Updated completed session', { exact: true }).waitFor()
      console.log('Browser verification passed: Enter, Tab, Escape, click away, no duplicate writes, retry, peer refresh and permissions, slow guarded Stop, completed edit, reload')
    } finally {
      await editor.context.close()
      await viewer.context.close()
    }
  }

  for (const [label, rows] of measurements) {
    const median = (key) => {
      const sorted = rows.flatMap((row) => row[key] === undefined ? [] : [row[key]]).sort((a, b) => a - b)
      return sorted.length ? Math.round(sorted[Math.floor(sorted.length / 2)]) : undefined
    }
    console.log(JSON.stringify({ label, ms: median('ms'), requests: median('requests'), blobs: median('blobs'), feedbackMs: median('localMs') }))
  }
  const html = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8')
  const scripts = [...html.matchAll(/(?:src|href)="\.\/(assets\/[^" ]+\.js)"/g)]
  const initial = await Promise.all(scripts.map(([, path]) => readFile(new URL(`../dist/${path}`, import.meta.url))))
  console.log(JSON.stringify({ label: 'initial JS', bytes: initial.reduce((sum, buffer) => sum + buffer.length, 0),
    gzipBytes: initial.reduce((sum, buffer) => sum + gzipSync(buffer).length, 0) }))
} finally {
  await browser?.close()
  await server?.close()
  await loader.close()
}
