import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { gzipSync } from 'node:zlib'
import { createServer, preview } from 'vite'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.STUDY_PLAYWRIGHT_MODULE || 'playwright')
const samples = Number(process.env.STUDY_BENCH_SAMPLES || 3)
const latency = Number(process.env.STUDY_BENCH_LATENCY || 25)
const now = new Date()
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
  browser = await chromium.launch({ executablePath: process.env.STUDY_CHROME_PATH })
  console.log(`Chromium ${browser.version()}; ${samples} sample(s); simulated ${latency}ms per REST request; 12 users × 24 months × 40 entries`)

  const routes = {
    Tracker: ['', '.entry'],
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

  function fixture() {
    const api = new FakeGitHub('synthetic', 'study-benchmark')
    api.calls = []
    const project = { id: projectId, name: 'Synthetic subject', color: '#4f46e5', archived: false }
    api.putRaw('tracker.json', JSON.stringify({ schemaVersion: 1, createdAt: now.toISOString() }))
    api.putRaw('workspace.json', JSON.stringify({ projects: [project], tags: [], timeZone: 'UTC' }))
    for (let user = 1; user <= 12; user++) {
      const login = `student-${user}`
      api.users[`local-benchmark-${login}`] = login
      for (let age = 0; age < 24; age++) {
        const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - age, 1))
        const monthKey = month.toISOString().slice(0, 7)
        const entries = Array.from({ length: 40 }, (_, index) => {
          const date = age === 0 && index < 6 ? now.getTime() - (index + 2) * 3_600_000 :
            Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1 + index % 20, 7 + index % 12)
          const start = new Date(Math.max(date, month.getTime())).toISOString()
          const end = new Date(Date.parse(start) + 1_800_000).toISOString()
          return { id: `${login}-${age}-${index}`, login, description: `Synthetic session ${index}`,
            projectId, tagIds: [], start, end, createdAt: start, updatedAt: end }
        })
        api.putRaw(`entries/${login}/${monthKey}.json`, JSON.stringify(entries))
      }
      if (user > 1 && user <= 7) api.putRaw(`timers/${login}.json`, JSON.stringify({
        id: `running-${user}`, login, start: new Date(now.getTime() - user * 600_000).toISOString(),
        description: 'Synthetic running session', projectId, tagIds: [],
      }))
    }
    return api
  }

  async function visit(api, login = 'student-1') {
    const context = await browser.newContext({ timezoneId: 'UTC', locale: 'en-US', serviceWorkers: 'block' })
    await context.addInitScript(({ login }) => sessionStorage.setItem('workaddict.session', JSON.stringify({
      mode: 'github', repo: 'synthetic/study-benchmark', branch: 'main', token: `local-benchmark-${login}`,
    })), { login })
    await context.route('**/*', async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin === origin) return route.continue()
      if (url.origin !== githubOrigin) return route.abort()
      const method = request.method()
      const headers = request.headers()
      const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'etag, retry-after',
        'access-control-allow-methods': 'GET,PUT,POST,PATCH,OPTIONS', 'access-control-allow-headers': '*' }
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
      const path = `${method} ${url.pathname}`
      api.calls.push(path)
      await pause(api.delay?.(method, url.pathname) ?? latency)
      const failure = api.fail?.(method, url.pathname, headers)
      if (failure) return route.fulfill({ status: failure, headers: cors, json: { message: 'Simulated failure' } })
      const etag = method === 'GET' && /\/git\/ref\/heads\//.test(url.pathname) ? `"${api.head}"` : undefined
      if (etag && headers['if-none-match'] === etag) return route.fulfill({ status: 304, headers: { ...cors, etag } })
      const response = await api.fetch(url.href, { method, headers, body: request.postData() ?? undefined })
      return route.fulfill({ status: response.status, headers: { ...cors,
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

  for (let sample = 0; sample < samples; sample++) {
    for (const name of ['Tracker', 'Dashboard', 'Calendar', 'Statistics']) {
      const api = fixture()
      const { context, page } = await visit(api)
      await arrived(page, name, true, api)
      await context.close()
    }
    const api = fixture()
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
