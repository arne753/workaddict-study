// Deliberately pinned to the synthetic-only deployment.
import { chromium, webkit } from 'playwright'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
const base = 'https://workaddict-study-d1-lab.arne753.workers.dev'
async function check(engine, mobile) {
  const browser = await engine.launch()
  const failures = [],
    traffic = [],
    frames = []
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 }
  const create = async () => {
    const page = await browser.newPage({
      viewport,
      hasTouch: mobile,
      locale: 'en-US',
      timezoneId: 'Europe/Brussels',
    })
    page.setDefaultTimeout(25000)
    page.on('pageerror', (e) => failures.push(e.message.slice(0, 100)))
    page.on('request', (req) => {
      if (!req.url().startsWith(base + '/') && !/^(data|blob):/.test(req.url()))
        failures.push('foreign origin')
    })
    page.on('websocket', (ws) =>
      ws.on('framereceived', (m) =>
        frames.push(m.payload.startsWith('{') ? JSON.parse(m.payload).event : m.payload),
      ),
    )
    page.on('response', (r) => {
      const path = new URL(r.url()).pathname
      if (path.startsWith('/api/')) {
        const h = r.headers()
        const action = r.request().postDataJSON()?.cmd?.[0]
        traffic.push([
          action ?? path.slice(5),
          r.status(),
          Number(h['x-study-read']),
          Number(h['x-study-written']),
        ])
        if (!r.ok()) failures.push(path + ' ' + r.status())
      }
    })
    return page
  }
  try {
    const dash = await create(),
      start = Date.now()
    await dash.goto(base + '/#/dashboard')
    await dash.locator('.study-team-row').first().waitFor()
    const elapsed = Date.now() - start
    assert.ok(traffic.some((r) => r[0] === 'history' && r[1] === 200 && r[2] > 0))
    assert.ok(traffic.some((r) => r[0] === 'messages/inbox'))
    for (const [route, title] of [
      ['calendar', 'Calendar'],
      ['stats', 'Statistics'],
      ['projects', 'Projects'],
      ['people', 'People'],
      ['settings', 'Settings'],
      ['', 'Tracker'],
    ]) {
      await dash.goto(base + '/#/' + route)
      await dash
        .getByRole('heading', { name: title, exact: true })
        .first()
        .waitFor({ state: 'attached' })
      if (route === 'stats') {
        await dash.getByRole('button', { name: 'Export', exact: true }).click()
        const download = dash.waitForEvent('download')
        await dash.getByRole('menuitem', { name: 'CSV (entries only)' }).click()
        assert.ok((await download).suggestedFilename().endsWith('.csv'))
      }
      assert.ok(
        await dash.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2),
        route + ' overflow',
      )
    }
    await dash.goto(base + '/#/dashboard')
    await dash.locator('.study-team-row').first().waitFor()
    {
      const tracker = await create()
      await tracker.goto(base + '/')
      const label = 'Review ' + randomUUID().slice(0, 8)
      await tracker.getByPlaceholder('What are you working on?').first().fill(label)
      await tracker.getByRole('button', { name: 'Start', exact: true }).first().click()
      await tracker.getByRole('button', { name: 'Stop', exact: true }).first().waitFor()
      const live = dash
        .locator('.study-team-row[data-running]')
        .getByText(label, { exact: true })
        .first()
      await live.waitFor({ state: mobile ? 'attached' : 'visible' })
      const isStop = (r) =>
        r.url() === base + '/api/command' && r.postDataJSON()?.cmd?.[0] === 'stopTimer'
      if (mobile) {
        await tracker.route(base + '/api/command', (route) =>
          isStop(route.request()) ? route.abort('internetdisconnected') : route.continue(),
        )
      }
      const request = tracker.waitForRequest(isStop)
      await tracker.getByRole('button', { name: 'Stop', exact: true }).first().click()
      const stop = await request
      const [, end, target] = stop.postDataJSON().cmd
      if (mobile) {
        await tracker
          .getByText('The timer stop could not be confirmed.', { exact: false })
          .first()
          .waitFor()
        await tracker.unroute(base + '/api/command')
        const retry = tracker.waitForResponse((response) => isStop(response.request()))
        await tracker.getByRole('button', { name: 'Retry stop', exact: true }).first().click()
        const response = await retry
        assert.equal(response.status(), 200)
        assert.deepEqual(response.request().postDataJSON(), stop.postDataJSON())
      }
      await tracker.close()
      await live.waitFor({ state: 'detached' })
      const entry = await dash.evaluate(
        async ({ base, target }) => {
          const call = async (path, token, body) =>
            fetch(base + '/api/' + path, {
              method: 'POST',
              headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
              body: JSON.stringify({ version: 1, ...body }),
            }).then((r) => r.json())
          const { lease } = await call('session', 'fixture-you', {})
          const { files } = await call('sync', lease, { since: 0 })
          const keys = files
            .filter((f) => f[0].startsWith('entries/you/'))
            .map((f) => f.slice(0, 2))
          const { entries } = await call('history', lease, { keys })
          return entries.filter((e) => e.id === target.timerId)
        },
        { base, target },
      )
      assert.equal(entry.length, 1)
      assert.equal(entry[0].end, end)
      assert.ok(frames.includes('timers') && frames.includes('history'))
    }
    assert.deepEqual(failures, [])
    console.log(
      JSON.stringify({ engine: engine.name(), mobile, dashboardMs: elapsed, traffic, frames }),
    )
  } finally {
    await browser.close()
  }
}
for (const engine of [chromium, webkit]) {
  if (process.argv[2] && process.argv[2] !== engine.name()) continue
  for (const mobile of [false, true]) await check(engine, mobile)
}
