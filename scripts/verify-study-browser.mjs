import assert from 'node:assert/strict'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const bar = (page, login) => button(page, `Project breakdown for ${login}`)
const heading = (page, name) => page.getByRole('heading', { name, level: 1, exact: true })
const navigation = (page) => page.getByRole('navigation', { name: 'Main', exact: true })
const row = (page, login) => page.getByRole('row').filter({ has: bar(page, login) })
const presetButton = (page) => page.locator('.dashboard-head .range-trigger')

function watchErrors(page) {
  page.setDefaultTimeout(12_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  return () => assert.deepEqual(errors, [], 'No unhandled browser exceptions')
}

async function navigate(page, name) {
  await navigation(page).getByRole('link', { name, exact: true }).click()
  await heading(page, name).waitFor()
}

async function selectPeriod(page, name) {
  await presetButton(page).click()
  await button(page, name).click()
  assert.match(await presetButton(page).innerText(), new RegExp(`^${name}`))
}

async function verifyNavigation({ dashboardFixture, dashboardDate, visit, origin }) {
  const api = dashboardFixture()
  const adminLogin = 'student-1'
  api.admins.add(adminLogin)
  api.putRaw(`timers/${adminLogin}.json`, JSON.stringify({
    ...api.json('timers/student-2.json'), id: 'navigation-timer', login: adminLogin,
    description: 'A deliberately long synthetic description in the running timer',
  }))

  for (const [login, manager] of [[adminLogin, true], ['student-2', false]]) {
    const { context, page } = await visit(api, login, { locale: 'de-DE' })
    try {
      await page.clock.install({ time: dashboardDate })
      await page.setViewportSize({ width: 1600, height: 800 })
      await page.goto(`${origin}/#/dashboard`)
      await heading(page, 'Übersicht').waitFor()
      await page.locator('.header-timer').waitFor()
      if (manager) await navigation(page).locator('[href="#/people"]').waitFor()
      const expected = ['#/dashboard', '#/', '#/calendar', '#/stats',
        ...(manager ? ['#/projects', '#/people'] : []), '#/settings']

      for (const width of [1600, 1440, 1393, 1392, 1280, 1153, 1152, 1151, 1001, 768, 390, 320]) {
        await page.setViewportSize({ width, height: width === 320 ? 256 : 800 })
        const nav = navigation(page)
        const label = `${login} at ${width} CSS px`
        const collapsed = manager && width <= 560
        assert.equal(await nav.count(), 1, label)
        assert.equal(await nav.getAttribute('class'), width > 1152 ? 'nav' : 'bottom-nav', label)
        assert.deepEqual(await nav.locator('a:visible').evaluateAll(links => links.map(link => link.getAttribute('href'))),
          collapsed ? expected.slice(0, 4) : expected, label)
        assert.equal(await nav.locator('[aria-current="page"]').getAttribute('href'), '#/dashboard', label)
        const clipped = await nav.locator('a:visible').evaluateAll(links => links.filter(link => {
          const { left, right, top, bottom, width, height } = link.getBoundingClientRect()
          return left < -1 || right > innerWidth + 1 || top < -1 || bottom > innerHeight + 1 ||
            document.elementFromPoint(left + width / 2, top + height / 2)?.closest('a') !== link
        }).map(link => link.getAttribute('href')))
        assert.deepEqual(clipped, [], `Every link fits and is clickable for ${label}`)
        const overflow = await page.locator('.header').evaluate(header => header.scrollWidth - header.clientWidth)
        assert(overflow <= 1, `Header must not cause horizontal page overflow for ${label}`)
        if (collapsed) {
          await nav.getByRole('button', { name: 'Mehr' }).click()
          assert.deepEqual(await nav.getByRole('menuitem').evaluateAll(links => links.map(link => link.getAttribute('href'))), expected.slice(4), label)
          await page.keyboard.press('Escape')
        }
      }

      await navigation(page).locator('[href="#/"]').click()
      await navigation(page).locator('[href="#/dashboard"]').click()
      await heading(page, 'Übersicht').waitFor()
    } finally {
      await context.close()
    }
  }
  console.log('Responsive navigation: direct Dashboard, all manager and worker links, and no header overflow at 320–1600 CSS px')
}

export async function verifyStudyTimerStop({ dashboardFixture, visit, origin, until }) {
  const api = dashboardFixture()
  const login = 'student-1'
  const timerPath = `timers/${login}.json`
  const start = new Date(Date.now() - 3_600_000).toISOString()
  const entryPath = `entries/${login}/${start.slice(0, 7)}.json`
  const timer = { id: 'interrupted-browser-stop', login, start,
    description: 'Synthetic stop recovery', projectId: null, tagIds: [] }
  api.putRaw(timerPath, JSON.stringify(timer))
  const { page, context } = await visit(api, login)
  const stop = (tab) => tab.locator('.header-timer').getByRole('button', { name: 'Stop', exact: true })
  const pending = (tab) => tab.getByText('Saving stop… Keep this page open until confirmed.')
  const refUpdate = (method, path) => method === 'PATCH' && path.includes('/git/refs/heads/')
  const entries = (id) => (api.json(entryPath) ?? []).filter((entry) => entry.id === id)
  const verifyEnd = (id, earliest, latest) => {
    const saved = entries(id)
    assert.equal(saved.length, 1)
    const end = Date.parse(saved[0].end)
    assert(end >= earliest && end <= latest, 'Stored end time was outside the original click window')
  }
  try {
    await page.goto(`${origin}/#/dashboard`)
    const other = await context.newPage()
    await other.goto(`${origin}/#/`)
    await stop(other).waitFor()
    let interrupted = false
    api.stall = (method, path) => {
      if (!refUpdate(method, path) || interrupted) return false
      interrupted = true
      return true
    }

    const clicked = Date.now()
    await stop(page).click()
    await pending(page).waitFor()
    await until(() => interrupted, 'Stop did not reach the simulated interrupted ref update')
    const interruptedAt = Date.now()
    assert.equal(api.json(timerPath)?.id, timer.id)
    assert.equal(entries(timer.id).length, 0)
    await page.close()

    const reopened = await context.newPage()
    await reopened.goto(`${origin}/#/`)
    await until(() => api.json(timerPath) === null, 'Reopened tab did not finish the pending stop')
    await stop(other).waitFor({ state: 'hidden' })
    verifyEnd(timer.id, clicked, interruptedAt)

    const next = { ...timer, id: 'failed-browser-stop', description: 'Synthetic stop retry' }
    api.putRaw(timerPath, JSON.stringify(next))
    await reopened.reload()
    const trackerStop = reopened.locator('.timer-bar').getByRole('button', { name: 'Stop', exact: true })
    let fail = true
    api.fail = (method, path) => {
      if (!fail || !refUpdate(method, path)) return undefined
      fail = false
      return 503
    }
    const secondClick = Date.now()
    await trackerStop.click()
    const retry = reopened.getByRole('button', { name: 'Retry stop' })
    await retry.waitFor()
    const failedAt = Date.now()
    assert.equal(api.json(timerPath)?.id, next.id)
    assert.equal(entries(next.id).length, 0)
    await retry.click()
    await until(() => api.json(timerPath) === null, 'Retry did not finish the stop')
    await retry.waitFor({ state: 'hidden' })
    verifyEnd(next.id, secondClick, failedAt)
    await reopened.reload()
    await reopened.locator('.timer-bar').getByRole('button', { name: 'Start', exact: true }).waitFor()
    await trackerStop.waitFor({ state: 'hidden' })
    console.log('Timer stop: desktop header, Tracker, interrupted tab, retry, second tab and persisted end times passed')
  } finally {
    await context.close()
  }
}

export async function verifyStudyBrowser({ dashboardFixture, dashboardDate, visit, origin, until, readTimeout, mobile }) {
  await verifyStudyTimerStop({ dashboardFixture, visit, origin, until })
  await verifyNavigation({ dashboardFixture, dashboardDate, visit, origin })
  const api = dashboardFixture()
  const adminLogin = 'student-1'
  const workerLogin = 'student-12'
  const oldPath = `entries/${workerLogin}/2023-08.json`
  const currentPath = `entries/${workerLogin}/2026-10.json`
  const timerPath = `timers/${workerLogin}.json`
  const oldEntry = { ...api.json(currentPath)[0], id: 'old-valid', projectId: 'archived-methods',
    start: '2023-08-03T08:00:00Z', end: '2023-08-03T09:00:00Z', description: 'Older study',
    createdAt: '2023-08-03T08:00:00Z', updatedAt: '2023-08-03T09:00:00Z' }
  const originalHistory = JSON.stringify([oldEntry, { ...oldEntry, id: 'old-invalid', start: 'invalid' }])
  const originalPreferences = JSON.stringify({ favoriteProjectIds: 42, preserve: true })
  api.admins.add(adminLogin)
  api.putRaw(currentPath, '[]')
  api.putRaw(oldPath, originalHistory)
  api.putRaw(`preferences/${workerLogin}.json`, originalPreferences)
  api.putRaw('workspace.json', JSON.stringify({ ...api.json('workspace.json'), timeZone: 'Europe/Brussels',
    study: { groups: [], direct: [{ login: adminLogin, projectIds: ['synthetic-subject'] }], sharedProjectIds: [] } }))

  const admin = await visit(api, adminLogin, { period: 'thisWeek', seedOnce: true })
  try {
    const { page } = admin
    const verifyErrors = watchErrors(page)
    await page.clock.install({ time: dashboardDate })
    await page.goto(`${origin}/#/dashboard`)
    await bar(page, adminLogin).waitFor()
    assert.match(await presetButton(page).innerText(), /^This week/)
    assert.match(await row(page, adminLogin).innerText(), /7:00/)
    await page.reload()
    await bar(page, adminLogin).waitFor()
    assert.match(await presetButton(page).innerText(), /^This week/)
    const color = await bar(page, adminLogin).locator('.team-project-segment').first()
      .evaluate((element) => getComputedStyle(element).backgroundColor)
    assert.equal(color, 'rgb(79, 70, 229)')
    await bar(page, adminLogin).hover()
    await page.getByRole('tooltip').getByText('Archived methods', { exact: true }).waitFor()
    await heading(page, 'Dashboard').hover()
    await page.getByRole('tooltip').waitFor({ state: 'hidden' })
    assert.equal(await navigation(page).getByRole('link', { name: 'Projects', exact: true }).count(), 1)
    await navigate(page, 'Calendar')
    await page.locator('.calendar-session').first().waitFor()
    await navigate(page, 'Statistics')
    await page.locator('.kpis').waitFor()
    await navigate(page, 'Settings')
    await page.getByText('Nocturne', { exact: true }).click()
    assert.equal(await page.locator('html').getAttribute('data-theme-family'), 'nocturne')
    await page.getByRole('radio', { name: 'Graphite' }).press('Space')
    assert.equal(await page.locator('html').getAttribute('data-theme-family'), null)
    await button(page, 'Save as a workspace').click()
    await page.getByText('Enabled on this device', { exact: true }).waitFor()
    const newTab = await admin.context.newPage()
    const verifyNewTabErrors = watchErrors(newTab)
    await newTab.goto(`${origin}/#/dashboard`)
    await bar(newTab, adminLogin).waitFor()
    assert.equal(await newTab.evaluate(() => sessionStorage.getItem('workaddict.session')), null)
    assert.match(await presetButton(newTab).innerText(), /^This week/)
    verifyErrors()
    verifyNewTabErrors()
    console.log('Administrator: weekly reload, standings, colored bars, hover, navigation and IndexedDB sign-in in a new tab passed')
  } finally {
    await admin.context.close()
  }

  api.collaboratorsForbidden = true
  const oldBlob = `/git/blobs/${api.files.get(oldPath).sha}`
  api.stall = (method, path) => method === 'GET' && path.endsWith(oldBlob)
  const beforeWorker = api.calls.length
  const oldBlobReads = () => api.calls.slice(beforeWorker).filter((path) => path.endsWith(oldBlob)).length
  const worker = await visit(api, workerLogin, { seedOnce: true,
    period: { preset: 'custom', custom: { from: 'invalid', to: '2026-10-28' } } })
  try {
    const { page } = worker
    const verifyErrors = watchErrors(page)
    await worker.context.addInitScript(() => {
      Object.defineProperty(globalThis, 'indexedDB', { get() { throw new DOMException('Unavailable', 'SecurityError') } })
    })
    await page.clock.install({ time: dashboardDate })
    await page.goto(`${origin}/#/dashboard`)
    await page.getByText('Loading study totals…', { exact: true }).waitFor()
    assert.match(await presetButton(page).innerText(), /^Today/)
    await until(() => oldBlobReads() === 1, 'The historical blob request started')
    await page.clock.fastForward(readTimeout + 1_000)
    await page.getByText(/GitHub took too long to respond/).waitFor()
    assert.equal(await page.getByRole('table', { name: 'Team now' }).getAttribute('aria-busy'), 'false')
    api.stall = undefined
    await button(page, 'Retry').click()
    await bar(page, workerLogin).waitFor()
    await row(page, workerLogin).getByLabel('Study time in period: 0:00').waitFor()
    assert.equal(oldBlobReads(), 2)
    await page.getByText('Synthetic running session', { exact: true }).first().waitFor()
    assert.equal(await navigation(page).getByRole('link', { name: 'Projects', exact: true }).count(), 0)
    await selectPeriod(page, 'All time')
    await bar(page, workerLogin).hover()
    await page.getByRole('tooltip').getByText('Archived methods', { exact: true }).waitFor()
    await heading(page, 'Dashboard').hover()
    await page.getByRole('tooltip').waitFor({ state: 'hidden' })
    await selectPeriod(page, 'This month')
    await page.reload()
    await bar(page, workerLogin).waitFor()
    assert.match(await presetButton(page).innerText(), /^This month/)

    await navigate(page, 'Tracker')
    await page.getByRole('textbox', { name: 'What are you working on?' }).fill('Browser-tested study session')
    await button(page.locator('.timer-bar'), 'Start').click()
    await until(() => Boolean(api.json(timerPath)?.id), 'Start persisted a synthetic timer')
    const runningId = api.json(timerPath).id
    await page.clock.runFor(2_500)
    await button(page.locator('.timer-bar'), 'Stop').click()
    await until(() => api.json(currentPath).some(({ id }) => id === runningId), 'Stop persisted the same entry')
    assert.equal(api.json(currentPath).filter(({ id }) => id === runningId).length, 1)
    assert.equal(api.files.get(oldPath).text, originalHistory)
    assert.equal(api.files.get(`preferences/${workerLogin}.json`).text, originalPreferences)
    await navigate(page, 'Dashboard')
    await bar(page, workerLogin).waitFor()
    verifyErrors()
    console.log('Worker: stalled archive recovery, older history, malformed preferences/records, denied collaborator list and IndexedDB, monthly reload and timer write passed')
  } finally {
    await worker.context.close()
  }

  if (!mobile) return
  const phone = await visit(api, workerLogin, { ...mobile, period: 'thisMonth', seedOnce: true })
  try {
    const { page } = phone
    const verifyErrors = watchErrors(page)
    await page.addInitScript(() => localStorage.setItem('workaddict.themeFamily', 'amethyst'))
    await page.clock.install({ time: dashboardDate })
    await page.goto(`${origin}/#/dashboard`)
    await bar(page, adminLogin).tap()
    const tooltip = page.getByRole('tooltip')
    await tooltip.getByText('Synthetic subject', { exact: true }).waitFor()
    const rect = await tooltip.boundingBox()
    assert(rect && rect.x >= 0 && rect.x + rect.width <= mobile.viewport.width + 1)
    await heading(page, 'Dashboard').tap()
    await tooltip.waitFor({ state: 'hidden' })
    await navigate(page, 'Calendar')
    await navigate(page, 'Statistics')
    await navigate(page, 'Settings')
    const themes = page.getByRole('group', { name: 'Themes' })
    assert.deepEqual(await themes.locator('.theme-option-name').allTextContents(), ['Graphite', 'Nocturne', 'Porcelain', 'Amethyst'])
    assert.equal(await page.locator('html').getAttribute('data-theme-family'), 'amethyst')
    assert.equal(await themes.getByRole('radio', { name: 'Amethyst' }).isChecked(), true)
    await themes.getByText('Porcelain', { exact: true }).tap()
    assert.equal(await page.locator('html').getAttribute('data-theme-family'), 'porcelain')
    assert.equal(await page.evaluate(() => localStorage.getItem('workaddict.themeFamily')), 'porcelain')
    assert.equal(api.files.get(`preferences/${workerLogin}.json`).text, originalPreferences)
    await navigate(page, 'Tracker')
    await navigate(page, 'Dashboard')
    await bar(page, workerLogin).waitFor()
    verifyErrors()
    console.log('iPhone-emulated WebKit: dashboard and touch tooltip fit the viewport; navigation passed')
  } finally {
    await phone.context.close()
  }
}
