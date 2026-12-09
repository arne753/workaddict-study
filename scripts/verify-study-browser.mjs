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

export async function verifyStudyBrowser({ dashboardFixture, dashboardDate, visit, origin, until, readTimeout, mobile }) {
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
    await navigate(page, 'Tracker')
    await navigate(page, 'Dashboard')
    await bar(page, workerLogin).waitFor()
    verifyErrors()
    console.log('iPhone-emulated WebKit: dashboard and touch tooltip fit the viewport; navigation passed')
  } finally {
    await phone.context.close()
  }
}
