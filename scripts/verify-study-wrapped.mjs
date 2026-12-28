import assert from 'node:assert/strict'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

const MONDAY = new Date('2026-12-14T15:00:00Z')
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }
const TITLE = 'Jouw studieweek'
const ARCHIVE = 'Weekarchief'
const NEXT = 'Volgende'

export async function verifyStudyAwardLatency({ fixture, visit, arrive, until, benchmark = false, baseline = false }) {
  const api = prepare(fixture)
  const open = (login) => api.putRaw(`preferences/${login}.json`,
    JSON.stringify({ wrappedViews: { '2026-W50': MONDAY.toISOString() } }))
  const ledger = 'wrapped/awards.json'
  const ledgerMessage = 'wrapped: confirm published weekly trophies'
  open('student-1')
  const { page, context } = await visit(api, 'student-2', { reducedMotion: 'reduce' })
  const row = (login) => page.locator('.study-team-row').filter({ has: page.getByText(login, { exact: true }) })
  const chips = (login) => row(login).locator('.wrapped-trophy')
  let releaseWrite = () => {}
  const measure = async (label, winner, trigger) => {
    const calls = api.calls.length
    const saves = api.messages.filter((message) => message === ledgerMessage).length
    const gate = new Promise((resolve) => { releaseWrite = resolve })
    let writeDelay
    const started = performance.now()
    api.waitForRequest = async (method, path) => {
      if (method !== 'PATCH' || !path.endsWith('/git/refs/heads/main')) return
      writeDelay = benchmark ? new Promise((resolve) => setTimeout(resolve, 8_000)) : gate
      await writeDelay
    }
    await trigger()
    await chips(winner).first().waitFor({ timeout: 20_000 })
    const chipMs = Math.round(performance.now() - started)
    const committedBeforeChips = api.messages.filter((message) => message === ledgerMessage).length > saves
    if (!baseline) {
      assert.equal(committedBeforeChips, false, `${label}: weekly chips must not wait for the ledger commit`)
      assert.equal(await row(winner).locator('.lifetime-trophies').count(), 0, `${label}: the early weekly result must not advance lifetime totals`)
    }
    releaseWrite()
    await until(() => writeDelay, `${label}: ledger confirmation attempted`)
    await writeDelay
    await until(() => api.messages.filter((message) => message === ledgerMessage).length > saves, `${label}: ledger written`)
    if (benchmark) console.log(JSON.stringify({ label, chipMs, committedBeforeChips, requests: api.calls.length - calls }))
  }
  try {
    await page.clock.install({ time: MONDAY })
    await measure('cold Dashboard', 'student-1', () => arrive(page, 'Dashboard', true, api, false))
    assert.equal(await chips('student-3').count(), 0, 'Another winner is hidden until they open the published recap')
    api.putRaw(ledger, JSON.stringify({ weeks: {} }))
    await measure('cached reload', 'student-1', () => page.reload())
    open('student-3')
    await measure('background history refresh', 'student-3', () => page.clock.fastForward(30_500))
    assert.ok(await chips('student-1').count(), 'Already verified chips remain visible after refresh')
  } finally {
    releaseWrite()
    await context.close()
  }
  if (!benchmark) await verifyStudyAwardRecovery({ fixture, visit, arrive, until })
}

async function verifyStudyAwardRecovery({ fixture, visit, arrive, until }) {
  const api = prepare(fixture)
  api.putRaw('preferences/student-1.json', JSON.stringify({ wrappedViews: { '2026-W50': MONDAY.toISOString() } }))
  const unchangedHead = api.head
  const { page, context } = await visit(api, 'student-2', { reducedMotion: 'reduce' })
  let releaseWrite
  const gate = new Promise((resolve) => { releaseWrite = resolve })
  const ledgerRefUpdate = (method, path) => method === 'PATCH' && path.endsWith('/git/refs/heads/main')
  let blockedWrite = false
  api.waitForRequest = async (method, path) => {
    if (!ledgerRefUpdate(method, path)) return
    blockedWrite = true
    await gate
  }
  api.fail = (method, path) => ledgerRefUpdate(method, path) ? 403 : undefined
  const chips = page.locator('.wrapped-trophy').first()
  try {
    await page.clock.install({ time: MONDAY })
    await arrive(page, 'Dashboard', true, api, false)
    await chips.waitFor({ timeout: 15_000 })
    await until(() => blockedWrite, 'late access rejection is waiting at the ledger ref update')
    releaseWrite()
    await chips.waitFor({ state: 'hidden' })
    assert.equal(api.head, unchangedHead)
    assert.equal(api.json('wrapped/awards.json'), undefined)
    api.fail = undefined
    await page.clock.fastForward(30_500)
    await chips.waitFor({ timeout: 15_000 })
    await until(() => api.messages.includes('wrapped: confirm published weekly trophies'), 'weekly award query recovered without input changes')
  } finally {
    releaseWrite()
    await context.close()
  }
}

export async function verifyStudyTrophyStability({ fixture, visit, arrive }) {
  const api = prepare(fixture)
  for (const login of ['student-1', 'student-3']) {
    api.putRaw(`preferences/${login}.json`, JSON.stringify({ wrappedViews: { '2026-W50': MONDAY.toISOString() } }))
  }
  const path = 'timers/student-1.json'
  api.putRaw(path, JSON.stringify({ id: 'synthetic-own-timer', login: 'student-1', start: '2026-12-14T14:30:00Z',
    projectId: 'synthetic-subject', description: 'Original synthetic description', tagIds: [] }))
  const { page, context } = await visit(api, 'student-1', { reducedMotion: 'reduce' })
  try {
    await page.clock.install({ time: MONDAY })
    await arrive(page, 'Dashboard', true, api, false)
    await page.locator('.wrapped-trophy').first().waitFor()
    await page.waitForFunction(() => [...document.querySelectorAll('.team-person-cell')]
      .filter((row) => row.querySelector('.wrapped-trophy')).length >= 2)
    await page.evaluate(() => {
      const read = () => [...document.querySelectorAll('.team-person-cell')].map((row) => ({
        login: row.querySelector('.team-login')?.textContent,
        trophies: [...row.querySelectorAll('.wrapped-trophy')].map((award) => award.textContent),
      })).filter(({ trophies }) => trophies.length)
      const start = JSON.stringify(read())
      const state = { losses: 0, visible: JSON.parse(start), wasMissing: false }
      new MutationObserver(() => {
        const missing = JSON.stringify(read()) !== start
        if (missing && !state.wasMissing) state.losses++
        state.wasMissing = missing
      }).observe(document.querySelector('.team-table'), { childList: true, subtree: true })
      window.trophyStability = state
    })
    const requestsBefore = api.calls.length
    for (const note of ['First refined description', 'Second refined description']) {
      await page.getByRole('button', { name: 'Edit description', exact: true }).click()
      const edit = page.getByRole('textbox', { name: 'Edit description' })
      await edit.fill(note)
      await edit.press('Enter')
      await edit.press('Tab')
      await edit.waitFor({ state: 'hidden' })
      await page.locator('.team-table').getByText(note, { exact: true }).waitFor()
      assert.equal(api.json(path).description, note)
      await page.clock.fastForward(8_500)
      await page.waitForTimeout(600)
    }
    const { losses, visible } = await page.evaluate(() => window.trophyStability)
    console.log(JSON.stringify({ label: 'Dashboard description and trophy revalidation', edits: 2, losses,
      trophyRows: visible.length, requests: api.calls.length - requestsBefore }))
    assert.equal(losses, 0, 'Confirmed trophies may not disappear during description saves or the next remote timer refresh')
    api.privateRepo = false
    await page.clock.fastForward(65_000)
    await page.locator('.wrapped-trophy').first().waitFor({ state: 'hidden' })
    await page.locator('.team-table').getByText('Second refined description', { exact: true }).waitFor()
    assert.equal(await page.locator('.wrapped-trophy').count(), 0, 'Trophies must clear when the access check rejects the workspace')
  } finally { await context.close() }
}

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

const freshButton = (page) => page.getByRole('button', { name: 'Bekijk mijn Wrapped', exact: true })
const replayButton = (page) => page.getByRole('button', { name: 'Bekijk je weekoverzicht', exact: true })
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
      await story.getByRole('button', { name: ARCHIVE }).click()
      assert.equal(await story.getByRole('region', { name: ARCHIVE }).evaluate((archive) => archive.scrollWidth <= archive.clientWidth + 1), true)
      await story.screenshot({ path: join(screenshotDir, `wrapped-${label}-archive.png`), animations: 'disabled' })
      await story.getByRole('button', { name: ARCHIVE }).click()
      const seen = new Set()
      const count = Number(await story.getByRole('progressbar').getAttribute('aria-valuemax'))
      for (let index = 0; index < count; index += 1) {
        const slide = await story.getAttribute('data-scene')
        assert.ok(!seen.has(slide), 'Capture each actual story scene once')
        seen.add(slide)
        await story.screenshot({ path: join(screenshotDir, `wrapped-${label}-${slide}.png`), animations: 'disabled' })
        if (slide === 'summary') break
        await story.getByRole('button', { name: NEXT, exact: true }).click()
      }
      assert.ok(seen.has('award-peakDay') && seen.has('summary'), 'The demo renders a Piekdag award scene and a summary')
      if (label === 'desktop') {
        const down = story.getByRole('button', { name: 'Afbeelding downloaden' })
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
        window.wrappedShare = { keys: Object.keys(data).sort(), title: data.title, name: file.name, type: file.type,
          files: data.files.length, width: bytes.getUint32(16), height: bytes.getUint32(20) }
      } })
    })
    await page.addInitScript((instant) => { Date.now = () => instant }, MONDAY.getTime())
    await arrive(page, 'Dashboard', true, api, false)
    assert.match(await page.locator('.dashboard-head .range-trigger').innerText(), /This month/)
    const banner = freshButton(page)
    await banner.waitFor()
    assert.equal(await banner.getAttribute('lang'), 'nl')
    assert.equal(await banner.evaluate((entry) => getComputedStyle(entry).animationName), 'none')
    assert.equal(await replayButton(page).count(), 0)
    const privacy = page.getByRole('button', { name: 'Wie kan zien dat ik Wrapped open?' })
    await privacy.hover()
    await page.getByRole('tooltip').getByText(/Je bekijkstatus wordt gesynchroniseerd/).waitFor()
    await page.keyboard.press('Escape')
    assert.match(await banner.evaluate((entry) => entry.getAttribute('aria-describedby').split(' ')
      .map((id) => document.getElementById(id)?.textContent).join(' ')), /Jouw Weekly Wrapped is er!.+Ontdek jouw studieweek.+Je bekijkstatus wordt gesynchroniseerd/)
    const first = api.calls.length
    const cached = await openAndMeasure(freshButton(page))
    const historyBlobs = new Set([...api.files].filter(([path]) => path.startsWith('entries/')).map(([, file]) => file.sha))
    assert.ok(!api.calls.slice(first).some((call) => historyBlobs.has(call.split('/').at(-1))), 'Opening a cached recap does not fetch story data')
    const story = storyFor(page)
    assert.equal(Number(await story.getAttribute('data-week-start')), Date.parse('2026-12-06T23:00:00Z'), 'Use the workspace Monday, not the device Monday')
    assert.equal(Number(await story.getAttribute('data-week-end')), Date.parse('2026-12-13T23:00:00Z'))
    assert.equal(await story.getAttribute('lang'), 'nl')
    assert.equal(await story.getByRole('heading', { level: 2 }).innerText(), 'Dit was jouw week, student-1')
    assert.match(await story.innerText(), /Week 50 · 2026.*7 dec\.? 2026.*13 dec\.? 2026/is)
    assert.equal(await story.locator('.wrapped-stage > div').evaluate((scene) => getComputedStyle(scene).animationName), 'none')
    await page.keyboard.press('ArrowRight')
    assert.equal(await story.getAttribute('data-scene'), 'total')
    assert.match(await story.innerText(), /9:00.*Geregistreerde studietijd/s)
    await page.keyboard.press('ArrowLeft')
    const awards = {
      grinder: 'Grinder', comeback: 'Comeback', peakDay: 'Piekdag', earlyBird: 'De Vroege Vogel',
      nightOwl: 'De Nachtuil', recordBreaker: 'Record Breaker', weekendWarrior: 'Weekend Warrior',
      marathon: 'Marathon', podiumKing: 'Podiumkoning', runnerUp: 'De Achtervolger', specialist: 'Specialist',
    }
    const scenes = ['welcome', 'total', 'comparison', 'subjects', 'rhythm', 'records', 'ranking', 'rival',
      ...Object.keys(awards).map((award) => `award-${award}`), 'team', 'summary']
    const progress = story.getByRole('progressbar', { name: 'Voortgang van je weekoverzicht' })
    assert.equal(Number(await progress.getAttribute('aria-valuemax')), scenes.length)
    assert.equal(await progress.locator('span').count(), scenes.length)
    for (const [index, scene] of scenes.entries()) {
      assert.equal(await story.getAttribute('data-scene'), scene)
      assert.equal(await progress.getAttribute('aria-valuetext'), `${index + 1} van ${scenes.length}`)
      if (scene === 'subjects') assert.match(await story.innerText(), /Archived Signals/)
      if (scene === 'ranking') {
        assert.equal(await story.getByRole('heading', { level: 2 }).innerText(), 'Jouw plek deze week')
        assert.equal(await story.locator('.wrapped-position').innerText(), '#2')
        assert.equal(await story.getByRole('combobox').count(), 0)
        assert.match(await story.innerText(), /alle actieve deelnemers in de werkruimte/)
        await story.getByRole('list', { name: 'Je plaatsen in eerdere weken' }).waitFor()
      }
      if (scene.startsWith('award-')) {
        const award = scene.slice('award-'.length)
        assert.equal(await story.locator('[data-award]').count(), 1)
        assert.equal(await story.locator('[data-award]').getAttribute('data-award'), award)
        assert.equal(await story.getByRole('heading', { level: 2 }).innerText(), awards[award])
        assert.equal(await story.locator('.wrapped-award-winner').count(), 1)
        assert.match(await story.locator('.wrapped-award-stat').innerText(), /\d/)
        if (award === 'peakDay') {
          assert.equal(await story.locator('.wrapped-award-winner').innerText(), 'student-3')
          assert.equal(await story.locator('.wrapped-award-stat').innerText(), '5:00')
          assert.match(await story.innerText(), /studietijd op één dag.*dinsdag 8 december/s)
          assert.doesNotMatch(await story.innerText(), /Gedeeld met/)
        }
      }
      if (scene !== 'summary') await story.getByRole('button', { name: NEXT, exact: true }).click()
    }
    await story.getByRole('button', { name: 'Weekoverzicht delen' }).click()
    await page.waitForFunction(() => window.wrappedShare)
    assert.deepEqual(await page.evaluate(() => window.wrappedShare), { keys: ['files', 'title'], files: 1,
      title: TITLE, name: 'workaddict-studieweek.png',
      type: 'image/png', width: 1080, height: 1920 })
    await story.getByRole('button', { name: ARCHIVE }).click()
    await story.getByRole('button', { name: 'Oudere week' }).click()
    assert.match(await story.innerText(), /Week 49 · 2026/i)
    assert.equal(await story.getAttribute('data-scene'), 'welcome')
    await story.getByRole('button', { name: NEXT, exact: true }).click()
    assert.notEqual(await story.getAttribute('data-scene'), 'welcome')
    await page.keyboard.press('Escape')
    await story.waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('wrapped-entry')), true)
    assert.match(await page.locator('.dashboard-head .range-trigger').innerText(), /This month/)
    assert.ok(api.messages.every((message) => ['preferences: record Weekly Wrapped openings', 'wrapped: confirm published weekly trophies'].includes(message)),
      'Wrapped writes only opening preferences and the award ledger')
    assert.equal(api.json('wrapped/awards.json')?.weeks?.['2026-W49'], undefined, 'Opening a historical recap does not confirm recreated awards')
    await page.reload()
    await replayButton(page).waitFor()
    console.log(JSON.stringify({ label: 'Wrapped cached history', ...cached, historyRequests: 0 }))
  } finally { await context.close() }

  await verifyStudyWrappedRelease({ fixture, visit, arrive })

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
  console.log('Weekly Wrapped: Dutch story, overall rankings, individual awards, shared history, navigation and share image passed.')
}

export async function verifyStudyWrappedRelease({ fixture, visit, arrive }) {
  const release = Date.parse('2026-12-14T06:00:00Z')
  const api = prepare(fixture)
  const { page, context } = await visit(api, 'student-1', { reducedMotion: 'reduce' })
  const installClock = (tab, time) => tab.addInitScript((instant) => {
    const key = 'wrapped-test-instant'
    let now = Number(sessionStorage.getItem(key) ?? instant)
    let resumedAt
    Date.now = () => now + (resumedAt === undefined ? 0 : Math.floor(performance.now() - resumedAt))
    window.setWrappedTestTime = (value) => {
      now = value
      resumedAt = undefined
      sessionStorage.setItem(key, String(value))
    }
    window.resumeWrappedTestTime = () => { resumedAt = performance.now() }
  }, time)
  try {
    await installClock(page, release - 1_000)
    await arrive(page, 'Dashboard', true, api, false)
    const story = storyFor(page)
    const archive = story.getByRole('region', { name: ARCHIVE })
    const releasedDates = /7 dec\.? 2026.+13 dec\.? 2026/
    await openAndMeasure(freshButton(page))
    assert.equal(Number(await story.getAttribute('data-week-start')), Date.parse('2026-11-29T23:00:00Z'))
    await story.getByRole('button', { name: ARCHIVE }).click()
    assert.ok((await archive.getByRole('option').allTextContents()).every((option) => !releasedDates.test(option)),
      'Before 07:00 even the archive must not offer the new week')
    await page.keyboard.press('Escape')
    await story.waitFor({ state: 'hidden' })
    await replayButton(page).waitFor()
    await page.evaluate((instant) => window.setWrappedTestTime(instant), release - 1)
    assert.equal(await replayButton(page).isVisible(), true, 'Keep the earlier recap until exactly 07:00')
    await page.evaluate((instant) => window.setWrappedTestTime(instant), release)
    await freshButton(page).waitFor()
    assert.equal(await freshButton(page).evaluate((entry) => entry.classList.contains('wrapped-entry-new')), true)
    assert.equal(await page.locator('.wrapped-trophy').count(), 0, 'The previous week’s trophies reset at the Monday release')

    const anotherTab = await context.newPage()
    await installClock(anotherTab, release)
    await arrive(anotherTab, 'Dashboard', true, api, false)
    await freshButton(anotherTab).waitFor()
    const member = (tab) => tab.locator('.team-person-cell').filter({ has: tab.locator('[title="@student-1"]') })
    assert.equal(await member(anotherTab).locator('.wrapped-trophy').count(), 0, 'The newly published week remains locked until opening')
    // Keep the boundary checks pinned, then let query timestamps advance while the tabs synchronize.
    await page.evaluate(() => window.resumeWrappedTestTime())
    await anotherTab.evaluate(() => window.resumeWrappedTestTime())
    await freshButton(page).focus()
    assert.equal(await freshButton(page).evaluate((entry) => entry.matches(':focus-visible')), true)
    await page.keyboard.press('Enter')
    await story.and(page.locator('[data-recap-ready="true"]')).waitFor()
    assert.equal(Number(await story.getAttribute('data-week-start')), Date.parse('2026-12-06T23:00:00Z'))
    await replayButton(anotherTab).waitFor()
    await anotherTab.close()
    // Return focus to the tab whose awards are checked below.
    await page.bringToFront()
    await story.getByRole('button', { name: ARCHIVE }).click()
    assert.match(await archive.getByRole('option').first().textContent(), releasedDates)
    await page.keyboard.press('Escape')
    await story.waitFor({ state: 'hidden' })
    await replayButton(page).waitFor()
    assert.equal(await replayButton(page).evaluate((entry) => entry.classList.contains('wrapped-entry-replay')), true)
    assert.equal(await freshButton(page).count(), 0)
    const counter = member(page).getByRole('button', { name: /Lifetime trophies.*student-1/ })
    const chips = member(page).locator('.wrapped-trophy')
    const saved = () => api.json('wrapped/awards.json')?.weeks
    try {
      await chips.first().waitFor()
    } catch (cause) {
      const originalTab = await member(page).evaluateAll((cells) => ({
        focused: document.hasFocus(),
        visibility: document.visibilityState,
        chips: cells[0]?.querySelectorAll('.wrapped-trophy').length ?? 0,
      })).catch(() => undefined)
      const savedCount = saved()?.['2026-W50']?.['student-1']?.length ?? 0
      throw new Error(`The original tab did not show the W50 award chips: ${JSON.stringify({ ...originalTab, savedCount })}`, { cause })
    }
    for (let attempt = 0; attempt < 30 && !saved()?.['2026-W50']?.['student-1']; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    const savedWeeks = saved()
    assert.equal(savedWeeks?.['2026-W50']?.['student-1']?.length, await chips.count(),
      `The current opening must commit confirmed awards: ${JSON.stringify({ savedWeeks, opening: api.json('preferences/student-1.json'), commits: api.messages })}`)
    const count = String(Object.values(savedWeeks).reduce((total, week) => total + (week['student-1']?.length ?? 0), 0))
    await counter.filter({ hasText: new RegExp(`^${count}$`) }).waitFor()
    assert.equal(await counter.innerText(), count, 'The current week may not count twice after it is saved')
    await page.locator('.dashboard-head .range-trigger').click()
    await page.getByRole('button', { name: 'Today', exact: true }).click()
    assert.equal(await counter.innerText(), count, 'Changing the Dashboard period does not change lifetime trophies')
    await replayButton(page).click()
    await story.getByRole('button', { name: ARCHIVE }).click()
    assert.match(await archive.getByRole('option').first().textContent(), releasedDates)
    await story.getByRole('button', { name: 'Sluiten', exact: true }).click()
    await page.evaluate((instant) => {
      window.setWrappedTestTime(instant)
      window.dispatchEvent(new Event('pageshow'))
    }, Date.parse('2026-12-21T06:05:00Z'))
    await freshButton(page).waitFor()
    await chips.first().waitFor({ state: 'hidden' })
    assert.equal(await counter.innerText(), count, 'The Monday reset removes weekly chips without clearing confirmed lifetime awards')
    await page.reload()
    await freshButton(page).waitFor()
    assert.equal(await counter.innerText(), count, 'Reloading after rollover reuses the saved lifetime total')
  } finally { await context.close() }
  console.log('Weekly Wrapped: workspace Monday release, banner, replay, cross-tab persistence, archive and lifetime tally passed.')
  await verifyStudyW51Recovery({ fixture, visit, arrive })
  await verifyStudyAwardRollout({ fixture, visit, arrive })
  await verifyStudyW52Publication({ fixture, visit, arrive })
  await verifyStudyRoutine({ fixture, visit, arrive })
}

async function verifyStudyW52Publication({ fixture, visit, arrive }) {
  const release = Date.parse('2026-12-28T06:00:00Z')
  const week = '2026-W52'
  const ledger = 'wrapped/awards.json'
  const api = prepare(fixture)
  for (const [path] of api.files) {
    if (path.startsWith('timers/')) api.putRaw(path, 'null')
    if (path.startsWith('entries/') && path.endsWith('/2026-12.json')) {
      api.putRaw(path, JSON.stringify(api.json(path).filter(({ end }) => end < '2026-12-20T23:00:00Z')))
    }
  }
  const append = (entry) => {
    const path = `entries/${entry.login}/2026-12.json`
    api.putRaw(path, JSON.stringify([...api.json(path), entry]))
  }
  for (const [login, end, description] of [['student-1', '18', 'synthetic study'], ['student-2', '12', 'one two three four five']]) {
    const start = '2026-12-23T08:00:00Z', until = `2026-12-23T${end}:00:00Z`
    append({ id: `w52-${login}`, login, start, end: until, description, projectId: 'synthetic-subject', tagIds: [],
      createdAt: start, updatedAt: until })
  }
  const nightStart = '2026-12-23T22:30:00Z', nightEnd = '2026-12-24T02:30:00Z'
  append({ id: 'w52-overnight', login: 'student-2', start: nightStart, end: nightEnd, description: '',
    projectId: 'synthetic-subject', tagIds: [], createdAt: nightStart, updatedAt: nightEnd })
  const crossing = ['student-3', 'student-4'].map((login) => ({ id: `crossing-${login}`, login, start: '2026-12-26T14:00:00Z',
    description: 'this crossing timer has more words than either completed session', projectId: 'synthetic-subject', tagIds: [] }))
  for (const timer of [...crossing, { ...crossing[0], id: 'monday-timer', login: 'student-2', start: '2026-12-28T00:00:00Z' }]) {
    api.putRaw(`timers/${timer.login}.json`, JSON.stringify(timer))
  }
  const seen = { favoriteProjectIds: [], wrappedViews: { '2026-W51': '2026-12-21T06:00:00.000Z' } }
  api.putRaw('preferences/student-1.json', JSON.stringify(seen))
  api.putRaw(ledger, JSON.stringify({ weeks: {}, memberships: {
    'student-1': [{ joinedAt: '2026-12-13T23:00:00.000Z' }],
    'student-2': [{ joinedAt: '2026-12-18T00:00:00.000Z' }],
  } }))
  const observer = await visit(api, 'student-1', { reducedMotion: 'reduce', period: 'thisMonth' })
  const dashboardAward = (page, name) => page.getByRole('button', { name, exact: true })
  const storyAward = (story, id) => story.locator(`[data-award="${id}"]`)
  const installClock = (page, initial) => page.addInitScript((instant) => {
    let now = Number(sessionStorage.getItem('w52-release-clock') ?? instant)
    Date.now = () => now
    window.setW52ReleaseClock = (time) => { now = time; sessionStorage.setItem('w52-release-clock', String(time)) }
  }, initial)
  async function showBabbelaar(page, trigger, login) {
    await trigger.click()
    const story = storyFor(page).and(page.locator('[data-recap-availability="ready"]'))
    await story.waitFor()
    assert.equal(Number(await story.getAttribute('data-week-start')), Date.parse('2026-12-20T23:00:00Z'))
    if (login) {
      const path = `preferences/${login}.json`
      for (let attempt = 0; attempt < 30 && !api.json(path)?.completedWeekViews?.[week]; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
      assert.ok(api.json(path)?.completedWeekViews?.[week], `${login} recorded a verified opening`)
    }
    const nightOwl = storyAward(story, 'nightOwl')
    for (let step = 0; step < 24 && !await nightOwl.isVisible(); step++) {
      await story.getByRole('button', { name: NEXT, exact: true }).click()
    }
    assert.match(await nightOwl.innerText(), /student-2/i)
    assert.match(await nightOwl.innerText(), /tussen 20\.00 en 05\.00 uur/)
    assert.equal(await nightOwl.locator('.wrapped-award-stat').innerText(), '4:00')
    const award = storyAward(story, 'babbelaar')
    for (let step = 0; step < 24 && !await award.isVisible(); step++) {
      await story.getByRole('button', { name: NEXT, exact: true }).click()
    }
    assert.match(await award.innerText(), /student-2/i)
    assert.equal(await award.locator('.wrapped-award-stat').innerText(), '5')
    await story.getByRole('button', { name: 'Sluiten', exact: true }).click()
  }
  try {
    const { page } = observer
    await installClock(page, release - 60_000)
    await arrive(page, 'Dashboard', true, api, false)
    await replayButton(page).waitFor()
    assert.equal(await freshButton(page).count(), 0, 'W52 is not published at 06:59 local')
    await page.evaluate((time) => {
      window.setW52ReleaseClock(time)
      window.dispatchEvent(new Event('pageshow'))
    }, release)
    await freshButton(page).waitFor()
    assert.ok(crossing.every(({ login }) => api.json(`timers/${login}.json`)), 'Both crossing timers are still running at 07:00')
    await showBabbelaar(page, freshButton(page), 'student-1')
    await dashboardAward(page, 'Comeback').waitFor()
    assert.equal(await dashboardAward(page, 'De Babbelaar').count(), 0, 'The public result does not unlock the other member’s badge')
    assert.equal(api.json(ledger)?.completedWeekAwards?.[week]?.['student-2'], undefined)
    assert.equal(api.json('preferences/student-1.json').wrappedViews['2026-W51'], seen.wrappedViews['2026-W51'])

    for (const timer of crossing) {
      append({ ...timer, end: new Date(release).toISOString(), createdAt: timer.start, updatedAt: new Date(release).toISOString() })
      api.putRaw(`timers/${timer.login}.json`, 'null')
    }
    await page.reload()
    await showBabbelaar(page, replayButton(page))
    const winner = await visit(api, 'student-2', { period: 'thisMonth' })
    try {
      await installClock(winner.page, release + 60_000)
      await arrive(winner.page, 'Dashboard', true, api, false)
      await showBabbelaar(winner.page, freshButton(winner.page), 'student-2')
      await dashboardAward(winner.page, 'De Babbelaar').waitFor()
      await dashboardAward(winner.page, 'De Nachtuil').hover()
      await winner.page.getByRole('tooltip').filter({ hasText: /tussen 20\.00 en 05\.00 uur/ }).waitFor()
      assert.equal(api.json(ledger).completedWeekAwards[week]['student-2'].filter((id) => id === 'babbelaar').length, 1)
      assert.deepEqual(api.json(ledger).nightOwlOvernight[week], ['student-2'])
      const saved = api.files.get(ledger).sha
      await winner.page.reload()
      await replayButton(winner.page).waitFor()
      await dashboardAward(winner.page, 'De Babbelaar').waitFor()
      assert.equal(api.files.get(ledger).sha, saved)
    } finally { await winner.context.close() }

    const archivedWeek = '2026-W53'
    const archivedStart = '2026-12-30T22:30:00Z', archivedEnd = '2026-12-31T02:30:00Z'
    append({ id: 'w53-overnight', login: 'student-2', start: archivedStart, end: archivedEnd, description: '',
      projectId: 'synthetic-subject', tagIds: [], createdAt: archivedStart, updatedAt: archivedEnd })
    const pref = 'preferences/student-2.json'
    const currentPrefs = api.json(pref)
    api.putRaw(pref, JSON.stringify({ ...currentPrefs, completedWeekViews: {
      ...currentPrefs.completedWeekViews, [archivedWeek]: '2027-01-04T06:00:00.000Z',
    } }))
    const currentLedger = api.json(ledger)
    api.putRaw(ledger, JSON.stringify({ ...currentLedger, completedWeekAwards: {
      ...currentLedger.completedWeekAwards, [archivedWeek]: { 'student-1': ['nightOwl'] },
    } }))
    await page.evaluate((time) => window.setW52ReleaseClock(time), Date.parse('2027-01-11T06:00:00Z'))
    await page.reload()
    await page.locator('.wrapped-entry').click()
    const archive = storyFor(page)
    await archive.getByRole('button', { name: ARCHIVE, exact: true }).click()
    let releaseOpening
    const heldOpening = new Promise((resolve) => { releaseOpening = resolve })
    const fetch = api.fetch
    let failedRecovery = false
    api.fetch = async (url, init) => {
      if (init?.method === 'POST' && new URL(String(url)).pathname.endsWith('/git/commits')) {
        const { message } = JSON.parse(String(init.body))
        if (message === 'preferences: record Weekly Wrapped openings') await heldOpening
        if (message === 'wrapped: confirm trophies from existing openings' && !failedRecovery) {
          failedRecovery = true
          return new Response(JSON.stringify({ message: 'Simulated recovery failure' }), { status: 503 })
        }
      }
      return fetch(url, init)
    }
    try {
      await Promise.all([
        page.waitForResponse((response) => response.status() === 503 && new URL(response.url()).pathname.endsWith('/git/commits')),
        archive.getByRole('button', { name: 'Oudere week' }).click(),
      ])
      await archive.and(page.locator('[data-recap-availability="ready"]')).waitFor()
      assert.equal(Number(await archive.getAttribute('data-week-start')), Date.parse('2026-12-27T23:00:00Z'))
      assert.equal(api.json(ledger).nightOwlOvernight?.[archivedWeek], undefined)
      assert.equal(api.json('preferences/student-1.json').completedWeekViews?.[archivedWeek], undefined)
      await archive.getByRole('button', { name: 'Sluiten', exact: true }).click()
      await archive.waitFor({ state: 'hidden' })
    } finally {
      releaseOpening()
      api.fetch = fetch
    }
    for (let attempt = 0; attempt < 30 && !api.json(ledger).nightOwlOvernight?.[archivedWeek]; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    assert.deepEqual(api.json(ledger).nightOwlOvernight[archivedWeek], ['student-2'])
    assert.deepEqual(api.json(ledger).completedWeekAwards[archivedWeek], { 'student-1': ['nightOwl'] })
    assert.ok(api.json('preferences/student-1.json').completedWeekViews[archivedWeek])
  } finally { await observer.context.close() }
  console.log('W52 publishes at 07:00, scores De Nachtuil overnight, excludes crossing timers, and distributes awards once per opening.')
}

async function verifyStudyW51Recovery({ fixture, visit, arrive }) {
  const release = Date.parse('2026-12-21T06:00:00Z')
  const week = '2026-W51'
  const api = prepare(fixture)
  for (const [path] of api.files) {
    if (path.startsWith('timers/')) api.putRaw(path, 'null')
    if (path.startsWith('entries/') && path.endsWith('/2026-12.json')) {
      api.putRaw(path, JSON.stringify(api.json(path).filter(({ end }) => end < '2026-12-13T23:00:00Z')))
    }
  }
  for (const [login, end, description] of [
    ['student-1', '14', 'synthetic quantum mechanics notes'],
    ['student-2', '12', 'review'],
  ]) {
    const path = `entries/${login}/2026-12.json`
    const start = '2026-12-16T08:00:00Z', until = `2026-12-16T${end}:00:00Z`
    api.putRaw(path, JSON.stringify([...api.json(path), { id: `recovery-${login}`, login, start, end: until, description,
      projectId: 'synthetic-subject', tagIds: [], createdAt: start, updatedAt: until }]))
  }
  const winnerPath = 'preferences/student-1.json'
  const unopenedPath = 'preferences/student-2.json'
  const legacy = { favoriteProjectIds: [], wrappedViews: { '2026-W50': MONDAY.toISOString(), [week]: null } }
  api.putRaw(winnerPath, JSON.stringify(legacy))
  const tracking = (login, start) => ({ id: `recovery-timer-${login}`, login, start, projectId: 'synthetic-subject', description: '', tagIds: [] })
  const crossing = 'timers/student-3.json'
  api.putRaw(crossing, JSON.stringify(tracking('student-3', '2026-12-20T22:59:00Z')))
  api.putRaw('timers/student-2.json', JSON.stringify(tracking('student-2', '2026-12-21T05:30:00Z')))
  const observer = await visit(api, 'student-2', { reducedMotion: 'reduce' })
  try {
    const { page } = observer
    await page.clock.install({ time: release })
    await arrive(page, 'Dashboard', true, api, false)
    await freshButton(page).click()
    const story = storyFor(page)
    await story.and(page.locator('[data-recap-availability="provisional"]')).waitFor()
    await story.getByRole('status').filter({ hasText: /We controleren/ }).waitFor()
    await story.press('ArrowRight')
    assert.equal(await story.getAttribute('data-scene'), 'welcome')
    await page.keyboard.press('Escape')
    assert.equal(api.json(unopenedPath)?.wrappedViews?.[week], undefined)
    assert.equal(api.json('wrapped/awards.json')?.weeks?.[week], undefined)
    api.putRaw(crossing, 'null')
    await page.clock.setFixedTime(new Date(release + 60_000))
    await page.reload()
    await page.getByRole('button', { name: 'De Babbelaar', exact: true }).waitFor()
    await page.getByRole('button', { name: /Lifetime trophies.*student-1/ }).waitFor()
    assert.ok(api.json('wrapped/awards.json')?.babbelaarWords?.[week]?.includes('student-1'))
    assert.deepEqual(api.json(winnerPath), legacy, 'The recovered winner keeps their original W51 opening')
    assert.equal(api.json('wrapped/awards.json')?.weeks?.[week]?.['student-2'], undefined)
    assert.equal(api.json(unopenedPath)?.wrappedViews?.[week], undefined)
    const saved = api.files.get('wrapped/awards.json').sha
    const winner = await visit(api, 'student-1', { reducedMotion: 'reduce' })
    try {
      await winner.page.clock.setFixedTime(new Date(release + 60_000))
      await arrive(winner.page, 'Dashboard', true, api, false)
      await replayButton(winner.page).waitFor()
      assert.equal(await freshButton(winner.page).count(), 0)
      assert.equal(api.files.get('wrapped/awards.json').sha, saved, 'A Dashboard reload cannot duplicate trophies')
    } finally { await winner.context.close() }
  } finally { await observer.context.close() }
  console.log('W51 recovery: a crossing timer delays publication, existing views recover earned trophies, and the winner keeps replay.')
}

async function verifyStudyAwardRollout({ fixture, visit, arrive }) {
  const release = Date.parse('2026-12-21T06:00:00Z')
  const week = '2026-W51'
  const api = prepare(fixture)
  for (const [path] of api.files) {
    if (path.startsWith('timers/')) api.putRaw(path, 'null')
    if (path.endsWith('/2026-12.json')) {
      api.putRaw(path, JSON.stringify(api.json(path).filter(({ end }) => end < '2026-12-13T23:00:00Z')))
    }
  }
  for (const [login, from, until, description] of [
    ['student-1', '09', '15', 'supercalifragilisticexpialidocious'],
    ['student-2', '14', '17', 'Één\t woord 🎉'],
    ['student-3', '09', '15', 'single'],
  ]) {
    const path = `entries/${login}/2026-12.json`
    const start = `2026-12-15T${from}:00:00Z`, end = `2026-12-15T${until}:00:00Z`
    api.putRaw(path, JSON.stringify([...api.json(path), { id: `award-release-${login}`, login, start, end,
      description, projectId: 'synthetic-subject', tagIds: [], createdAt: start, updatedAt: end }]))
  }
  const past = 'entries/student-2/2026-12.json'
  api.putRaw(past, JSON.stringify(api.json(past).filter(({ start }) => !start.startsWith('2026-12-09'))))
  const historical = { '2026-W50': { 'student-1': ['grinder', 'earlyBird', 'nightOwl'] } }
  const memberships = { 'student-1': [{ joinedAt: '2026-12-14T06:00:00.000Z' }], 'student-2': [{ joinedAt: '2026-11-16T00:00:00.000Z' }] }
  api.putRaw('wrapped/awards.json', JSON.stringify({ weeks: historical, memberships }))
  const preference = 'preferences/student-2.json'
  api.putRaw(preference, JSON.stringify({ favoriteProjectIds: ['synthetic-subject'] }))
  const observer = await visit(api, 'student-1', { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const page = observer.page
  const newAwards = page.getByRole('button', { name: /^(De Babbelaar|De Doorzetter)$/ })
  const setInitialTime = (tab, time) => tab.addInitScript((instant) => {
    let now = Number(sessionStorage.getItem('award-rollout-time') ?? instant)
    Date.now = () => now
    window.advanceAwardRolloutTime = (duration) => { now += duration }
  }, time)
  const reloadAt = async (tab, time) => {
    await tab.evaluate((instant) => sessionStorage.setItem('award-rollout-time', String(instant)), time)
    await tab.reload()
  }
  try {
    await page.clock.install({ time: release })
    await setInitialTime(page, release - 1)
    await arrive(page, 'Dashboard', true, api, false)
    await freshButton(page).waitFor()
    const historicalTrophies = page.getByRole('button', { name: /Lifetime trophies.*student-1: 3/ })
    await historicalTrophies.hover()
    await page.getByRole('tooltip').getByText('De Vroege Vogel', { exact: true }).waitFor()
    await page.getByRole('tooltip').getByText('De Nachtuil', { exact: true }).waitFor()
    assert.equal(await newAwards.count(), 0)
    await reloadAt(page, release)
    await freshButton(page).waitFor()
    assert.equal(await newAwards.count(), 0)

    const winner = await visit(api, 'student-2', { reducedMotion: 'reduce' })
    try {
      await setInitialTime(winner.page, release)
      await arrive(winner.page, 'Dashboard', true, api, false)
      await winner.page.getByRole('button', { name: /Lifetime trophies.*student-1: 3/ }).waitFor()
      await openAndMeasure(freshButton(winner.page))
      const story = storyFor(winner.page)
      await story.and(winner.page.locator('[data-recap-availability="ready"]')).waitFor()
      assert.equal(Number(await story.getAttribute('data-week-start')), Date.parse('2026-12-13T23:00:00Z'))
      for (let attempt = 0; attempt < 30 && !api.json('wrapped/awards.json')?.comebackWinners?.[week]; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
      const awarded = new Map()
      for (let step = 0; step < 24; step++) {
        const { scene, award, score } = await story.evaluate((dialog) => ({
          scene: dialog.dataset.scene,
          award: dialog.querySelector('[data-award]')?.getAttribute('data-award'),
          score: dialog.querySelector('.wrapped-award-stat')?.textContent,
        }))
        if (award) awarded.set(award, score)
        if (scene === 'summary') break
        await story.press('ArrowRight')
      }
      assert.equal(awarded.get('babbelaar'), '2')
      assert.equal(awarded.get('doorzetter'), '120')
      assert.equal(awarded.get('comeback'), '+3:00')
      await winner.page.keyboard.press('Escape')
      await replayButton(winner.page).waitFor()
    } finally { await winner.context.close() }

    const saved = api.json('wrapped/awards.json')
    assert.deepEqual(saved.weeks, { ...historical, [week]: { 'student-2': ['doorzetter'] } })
    assert.deepEqual(saved.babbelaarWords, { [week]: ['student-2'] })
    assert.deepEqual(saved.comebackWinners, { [week]: { 'student-2': { start: '2026-12-13T23:00:00.000Z', end: '2026-12-20T23:00:00.000Z' } } })
    assert.deepEqual(saved.memberships, memberships)
    const first = api.calls.length
    const confirmedPreference = api.files.get(preference).sha
    await page.reload()
    const doorzetter = page.getByRole('button', { name: 'De Doorzetter', exact: true })
    await doorzetter.hover()
    const tip = page.getByRole('tooltip')
    await tip.getByText(/120 punten voor studeren/).waitFor()
    assert.equal(await newAwards.count(), 2)
    assert.ok(!api.calls.slice(first).some((path) => path.endsWith(confirmedPreference)), 'Observers reuse the confirmed ledger')
    const lifetime = page.getByRole('button', { name: /Lifetime trophies.*student-2: 3/ })
    await lifetime.hover()
    await tip.getByText('De Doorzetter', { exact: true }).waitFor()
    await tip.getByText('De Babbelaar', { exact: true }).waitFor()
    await tip.getByText('Comeback', { exact: true }).waitFor()
    const comeback = page.getByRole('button', { name: 'Comeback', exact: true })
    await comeback.waitFor()
    const correction = { ...saved, memberships: { ...memberships, 'student-2': [{ joinedAt: '2026-12-15T00:00:00.000Z' }] } }
    api.putRaw('wrapped/awards.json', JSON.stringify(correction))
    const observerPreference = 'preferences/student-1.json'
    api.putRaw(observerPreference, JSON.stringify({ favoriteProjectIds: ['synthetic-subject'] }))
    const pendingPreference = api.files.get(observerPreference).sha
    let releasePreference
    const holdPreference = new Promise((resolve) => { releasePreference = resolve })
    let waitingForTrophies = false
    api.waitForRequest = async (method, path) => {
      if (method !== 'GET' || !path.endsWith(pendingPreference)) return
      waitingForTrophies = true
      await holdPreference
    }
    const correctedLifetime = page.getByRole('button', { name: /Lifetime trophies.*student-2: 2/ })
    try {
      await page.evaluate(() => window.advanceAwardRolloutTime(31_000))
      await page.clock.fastForward(31_000)
      for (let attempt = 0; attempt < 30 && !waitingForTrophies; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
      assert.ok(waitingForTrophies, 'The weekly refresh is still waiting for the observer’s preferences')
      await correctedLifetime.waitFor()
      assert.equal(await comeback.count(), 0, 'Revised evidence hides a previously displayed Comeback')
      assert.equal(await newAwards.count(), 2, 'The same refresh retains the other confirmed awards')
    } finally {
      releasePreference()
      api.waitForRequest = undefined
    }
    await reloadAt(page, Date.parse('2026-12-28T06:00:00Z'))
    await correctedLifetime.waitFor()
    assert.equal(await newAwards.count(), 0)
  } finally { await observer.context.close() }
  console.log('2026-W51 award rollout: Dutch word and weighted scores, winner-opened visibility, ledger and desktop trophies passed.')
}

export async function verifyStudyRoutine({ fixture, visit, arrive }) {
  const api = prepare(fixture)
  api.repoId = 2 // Stable W53 routine draw on main.
  for (const [path] of api.files) {
    if (path.startsWith('timers/')) api.putRaw(path, 'null')
    if (path.startsWith('entries/') && path.endsWith('/2026-12.json')) {
      api.putRaw(path, JSON.stringify(api.json(path).filter(({ end }) => end < '2026-12-27T23:00:00Z')))
    }
  }
  const login = 'student-2'
  api.putRaw('entries/student-2/2026-12.json', JSON.stringify([28, 29, 30, 31].map(day => {
    const start = '2026-12-' + day + 'T19:00:00Z'
    const end = start.replace('19:', '20:')
    return { id: 'evening-' + day, start, end, login, createdAt: start, updatedAt: end, description: 'regular evening',
      projectId: 'synthetic-subject', tagIds: [] }
  })))
  const name = "De 9 to 5'er"
  for (const viewer of ['student-1', login]) {
    const { page, context } = await visit(api, viewer, { reducedMotion: 'reduce' })
    try {
      await page.addInitScript(() => { Date.now = () => Date.parse('2027-01-04T06:00:00Z') })
      await arrive(page, 'Dashboard', true, api, false)
      await freshButton(page).click()
      const story = storyFor(page).and(page.locator('[data-recap-availability="ready"]'))
      await story.waitFor()
      const award = story.locator('[data-award="nineToFive"]')
      for (let step = 0; step < 24 && !await award.isVisible(); step++) {
        assert.equal(await story.locator('[data-award="babbelaar"]').count(), 0)
        await story.getByRole('button', { name: NEXT, exact: true }).click()
      }
      assert.equal(await award.locator('h2').innerText(), name)
      assert.equal(await award.locator('.wrapped-award-stat').innerText(), '100 / 100')
      assert.match(await award.innerText(), /student-2/i)
      await story.getByRole('button', { name: 'Sluiten', exact: true }).click()
      const badge = page.getByRole('button', { name, exact: true })
      const recorded = () => api.json('wrapped/awards.json')?.completedWeekAwards?.['2026-W53']?.[login]
      if (viewer !== login) {
        assert.equal(await badge.count(), 0)
        assert.equal(recorded(), undefined)
      } else {
        await badge.hover()
        await page.getByRole('tooltip').filter({ hasText: '100 / 100 consistentiescore' }).waitFor()
        await page.reload()
        await replayButton(page).waitFor()
        await badge.waitFor()
        assert.deepEqual(recorded().filter(id => id === 'nineToFive'), ['nineToFive'])
      }
    } finally { await context.close() }
  }
  console.log('W53 routine story, verified opening, badge, tooltip and reload passed.')
}
