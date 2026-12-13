import assert from 'node:assert/strict'

const member = 'student-1'
const groupId = 'stress-cohort'
const dateStateKey = 'workaddict.stats:github:synthetic/study-benchmark'

function expectedTotals(history, timers, asOf) {
  const finishedMinutes = history.reduce((total, entry) => total + (Date.parse(entry.end) - Date.parse(entry.start)) / 60_000, 0)
  const liveMinutes = timers.reduce((total, timer) => total + (asOf - Date.parse(timer.start)) / 60_000, 0)
  const minutes = Math.round(finishedMinutes + liveMinutes)
  return {
    count: String(history.length + timers.length),
    time: `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`,
    completed: history.length,
  }
}

async function waitForTotals(page, expected) {
  await page.waitForFunction(({ count, time, completed }) => {
    const values = document.querySelectorAll('.kpis .value')
    const histogram = [...document.querySelectorAll('[data-study-chart="sessions"] .study-horizontal button > span:last-child')]
    return values[0]?.textContent === time && values[1]?.textContent === count && histogram.length === 7 &&
      histogram.reduce((total, cell) => total + Number(cell.textContent), 0) === completed
  }, expected, { timeout: 30_000 })
}

export async function verifyStudyStress({ fixture, at, visit, origin, samples }) {
  const results = []
  for (let sample = 0; sample < samples; sample += 1) {
    const api = fixture(at)
    const workspace = api.json('workspace.json')
    workspace.study = {
      groups: [{ id: groupId, name: 'Synthetic cohort', members: [member], projectIds: [] }],
      sharedProjectIds: workspace.projects.map(({ id }) => id), direct: [],
    }
    api.putRaw('workspace.json', JSON.stringify(workspace))
    const paths = [...api.files.keys()]
    const history = paths.filter((path) => path.startsWith('entries/')).flatMap((path) => api.json(path))
    const timers = paths.filter((path) => path.startsWith('timers/')).map((path) => api.json(path))
    assert.ok(history.length >= 50_000, 'The scaled fixture contains at least 50,000 completed entries')
    const wholeWorkspace = expectedTotals(history, timers, at.getTime())
    const cohort = expectedTotals(history.filter(({ login }) => login === member), [], at.getTime())
    const { context, page } = await visit(api)
    try {
      await context.addInitScript((key) => {
        sessionStorage.setItem(key, JSON.stringify({ v: 1, preset: 'allTime' }))
        window.stressFrames = []
        new MutationObserver(() => {
          const [duration, count] = document.querySelectorAll('.kpis .value')
          if (!duration || !count) return
          const sample = [duration.textContent, count.textContent]
          const previous = window.stressFrames.at(-1)
          if (!previous || previous[0] !== sample[0] || previous[1] !== sample[1]) window.stressFrames.push(sample)
        }).observe(document, { subtree: true, childList: true, characterData: true })
      }, dateStateKey)
      await page.clock.setFixedTime(at)
      const start = performance.now()
      await page.goto(`${origin}/#/stats`)
      await waitForTotals(page, wholeWorkspace)
      const coldMs = Math.round(performance.now() - start)
      const coldRequests = api.calls.length
      assert.deepEqual(await page.evaluate(() => window.stressFrames), [[wholeWorkspace.time, wholeWorkspace.count]],
        'The saved reporting period never renders partial totals')
      await page.locator('#stats-range').getByText('All time', { exact: true }).waitFor()

      const filteredAt = performance.now()
      await page.locator('.filters').getByRole('combobox', { name: 'Study group', exact: true }).selectOption(groupId)
      await waitForTotals(page, cohort)
      const filterMs = Math.round(performance.now() - filteredAt)
      assert.deepEqual(api.calls.slice(coldRequests), [], 'The cached group filter makes no requests')
      results.push({ coldMs, coldRequests, filterMs, filterRequests: api.calls.length - coldRequests,
        historicalEntries: history.length, runningTimers: timers.length, filteredHistEntries: cohort.completed })
    } finally {
      await context.close()
    }
  }
  console.log(JSON.stringify({ label: 'All-time Statistics stress with saved period and cached group filter', runs: results }))
}
