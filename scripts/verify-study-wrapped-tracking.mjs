import assert from 'node:assert/strict'

const RELEASE = Date.parse('2026-12-14T06:00:00Z')
const OPENED = new Date('2026-12-14T15:05:00Z')
const WEEK = '2026-W50'
const PREVIOUS = '2026-W49'
const EARLIER = '2026-W48'
const MESSAGE = 'preferences: record Weekly Wrapped openings'
const launcher = (page) => page.getByRole('button', { name: 'Bekijk mijn Wrapped', exact: true })
const replay = (page) => page.getByRole('button', { name: 'Bekijk je weekoverzicht', exact: true })
const story = (page) => page.getByRole('dialog', { name: 'Jouw studieweek' })
const trophy = (page, login, name) => page.getByRole('rowheader').filter({ hasText: login }).getByRole('button', { name, exact: true })
const recording = (api, login) => api.json(`preferences/${login}.json`)?.wrappedViews
const oldKey = (login) => `workaddict.wrapped-seen.v1:${JSON.stringify(['github', 'synthetic/study-benchmark', 'main', login])}`

function makeFixture(FakeGitHub) {
  const api = new FakeGitHub('synthetic', 'study-benchmark')
  api.calls = []
  api.callTimes = []
  api.admins.add('student-3')
  api.names['student-1'] = 'Synthetic Viewer'
  api.putRaw('tracker.json', JSON.stringify({ schemaVersion: 1, createdAt: OPENED.toISOString() }))
  api.putRaw('workspace.json', JSON.stringify({ timeZone: 'Europe/Brussels', tags: [], projects: [
    { id: 'physics', name: 'Synthetic subject', color: '#8080ff', archived: false },
  ] }))
  api.putRaw('roles.json', JSON.stringify({ roles: { 'student-2': 'leader' } }))
  for (const login of ['student-1', 'student-2', 'student-3']) {
    api.users[`local-benchmark-${login}`] = login
    const entry = (date) => ({ id: `${login}-${date}`, login, description: 'Synthetic study', projectId: 'physics', tagIds: [],
      start: `${date}T08:00:00.000Z`, end: `${date}T10:00:00.000Z`, createdAt: `${date}T08:00:00.000Z`, updatedAt: `${date}T10:00:00.000Z` })
    api.putRaw(`entries/${login}/2026-11.json`, JSON.stringify([entry('2026-11-25')]))
    api.putRaw(`entries/${login}/2026-12.json`, JSON.stringify([entry('2026-12-02'), entry('2026-12-09'),
      ...(login === 'student-2' ? [entry('2026-12-12')] : [])]))
    api.putRaw(`timers/${login}.json`, 'null')
  }
  return api
}

function gate() {
  let release
  const promise = new Promise((resolve) => { release = resolve })
  return { promise, release }
}

async function closeStory(page) {
  await story(page).getByRole('button', { name: 'Sluiten', exact: true }).click()
  await story(page).waitFor({ state: 'hidden' })
}

export async function verifyWrappedTracking({ FakeGitHub, visit, origin, arrive, until }) {
  const api = makeFixture(FakeGitHub)
  const viewerPath = 'preferences/student-1.json'
  api.users['local-benchmark-observer'] = 'observer'
  api.readOnlyMembers.add('observer')
  api.putRaw(viewerPath, JSON.stringify({ favoriteProjectIds: ['physics'], unknown: { retain: true } }, null, 2) + '\n')
  api.putRaw('preferences/student-2.json', JSON.stringify({ favoriteProjectIds: [] }, null, 2) + '\n')
  const initialBytes = Buffer.byteLength(api.files.get(viewerPath).text)
  const otherPreference = api.files.get('preferences/student-2.json').sha
  const historyBlob = api.files.get('entries/student-1/2026-12.json').sha
  const blockHistory = gate(), blockWrite = gate()
  api.waitForRequest = (method, path) => method === 'GET' && path.endsWith(`/git/blobs/${historyBlob}`) ? blockHistory.promise :
    method === 'PATCH' && path.includes('/git/refs/heads/') ? blockWrite.promise : undefined
  const desktop = await visit(api)
  try {
    await desktop.page.clock.setFixedTime(new Date(OPENED.getTime() - 60_000))
    await desktop.page.goto(`${origin}/#/dashboard`)
    await launcher(desktop.page).click()
    await story(desktop.page).getByText('We laden de gegevens voor deze week…', { exact: true }).waitFor()
    assert.equal(recording(api, 'student-1'), undefined)
    assert.equal(await desktop.page.evaluate((key) => localStorage.getItem(key), oldKey('student-1')), null)
    assert.ok(!api.calls.some((call) => call.endsWith(`/git/blobs/${otherPreference}`)), 'Dashboard waits for a verified award before reading another preference')
    await closeStory(desktop.page)
    await launcher(desktop.page).click()
    await desktop.page.clock.setFixedTime(OPENED)
    blockHistory.release()
    await story(desktop.page).and(desktop.page.locator('[data-recap-availability="ready"]')).waitFor()
    await until(() => api.calls.some((call) => call.startsWith('PATCH ')), 'First opening did not start a preference commit')
    await closeStory(desktop.page)
    await replay(desktop.page).waitFor()
    assert.equal(recording(api, 'student-1'), undefined, 'Local replay is available before the write commits')
    assert.equal(await trophy(desktop.page, 'student-1', 'De Achtervolger').count(), 0, 'Trophies wait for the synced marker')
    blockWrite.release()
    await until(() => recording(api, 'student-1')?.[WEEK] === OPENED.toISOString(), 'Opening time was not the actual successful load')
    await trophy(desktop.page, 'student-1', 'De Achtervolger').waitFor()
    assert.deepEqual(api.json(viewerPath), { favoriteProjectIds: ['physics'], unknown: { retain: true }, wrappedViews: { [WEEK]: OPENED.toISOString() } })
    const previousWrites = api.calls.filter((call) => call.startsWith('PATCH ')).length
    await replay(desktop.page).click()
    await closeStory(desktop.page)
    assert.equal(api.calls.filter((call) => call.startsWith('PATCH ')).length, previousWrites)
  } finally { blockHistory.release(); blockWrite.release(); await desktop.context.close() }

  const seenBlob = api.files.get(viewerPath).sha
  const blockPreference = gate()
  api.waitForRequest = (method, path) => method === 'GET' && path.endsWith(`/git/blobs/${seenBlob}`) ? blockPreference.promise : undefined
  const phone = await visit(api, 'student-1', { viewport: { width: 390, height: 844 }, hasTouch: true })
  try {
    await phone.page.clock.setFixedTime(OPENED)
    await arrive(phone.page, 'Dashboard', true, api, false)
    await until(() => api.calls.some((call) => call.endsWith(`/git/blobs/${seenBlob}`)), 'Phone did not ask for its preference')
    assert.equal(await launcher(phone.page).count(), 0, 'No large-banner flash while own preference is still loading')
    await phone.page.evaluate(() => {
      window.unseenBannerFlashed = false
      new MutationObserver(() => { if (document.querySelector('.wrapped-entry-new')) window.unseenBannerFlashed = true })
        .observe(document, { subtree: true, attributes: true, childList: true })
    })
    blockPreference.release()
    await replay(phone.page).waitFor()
    await trophy(phone.page, 'student-1', 'De Achtervolger').tap()
    const tip = phone.page.getByRole('tooltip').filter({ hasText: 'De tweede plaats' })
    assert.match(await tip.innerText(), /#2.*2:00/s)
    await replay(phone.page).click()
    await story(phone.page).and(phone.page.locator('[data-recap-ready="true"]')).waitFor()
    await closeStory(phone.page)
    assert.equal(await phone.page.evaluate(() => window.unseenBannerFlashed), false)
    assert.equal(api.messages.filter((message) => message === MESSAGE).length, 1, 'A remote seen record never writes on replay')
  } finally { blockPreference.release(); await phone.context.close() }

  const legacy = await visit(api, 'student-2')
  try {
    await legacy.page.clock.setFixedTime(OPENED)
    await legacy.page.addInitScript((key) => localStorage.setItem(key, '["2026-12-07","2026-11-30","invalid"]'), oldKey('student-2'))
    await arrive(legacy.page, 'Dashboard', true, api, false)
    await replay(legacy.page).waitFor()
    assert.equal(await launcher(legacy.page).count(), 0)
    await until(() => Object.hasOwn(recording(api, 'student-2') ?? {}, WEEK), 'Legacy record was not synchronized')
    assert.deepEqual(recording(api, 'student-2'), { [WEEK]: null, [PREVIOUS]: null })
    await trophy(legacy.page, 'student-2', 'Weekend Warrior').waitFor()
    assert.equal(api.messages.filter((message) => message === MESSAGE).length, 2, 'The legacy batch uses one commit')
    await arrive(legacy.page, 'Settings', false, api, false)
    assert.equal(await legacy.page.getByText('Weekly Wrapped Analytics', { exact: true }).count(), 0, 'Non-admin Team Leaders have no analytics')
  } finally { await legacy.context.close() }

  const owner = await visit(api, 'student-3')
  try {
    await owner.page.clock.setFixedTime(OPENED)
    const setup = api.calls.length
    await arrive(owner.page, 'Settings', true, api, false)
    const panel = owner.page.locator('details.wrapped-analytics')
    const table = panel.getByRole('table', { name: 'Weekly Wrapped member views' })
    await panel.getByText('Weekly Wrapped Analytics', { exact: true }).waitFor()
    assert.ok(!api.calls.slice(setup).some((call) => call.endsWith(`/git/blobs/${seenBlob}`)), 'Collapsed analytics does not read other preferences')
    const before = api.calls.length
    await panel.getByText('Weekly Wrapped Analytics', { exact: true }).click()
    await table.waitFor()
    const overviewRequests = api.calls.slice(before)
    assert.ok(overviewRequests.every((call) => call.startsWith('GET ')), 'Opening analytics is read-only')
    assert.equal(await panel.getAttribute('lang'), 'en')
    const expectedDates = await owner.page.evaluate(() => {
      const english = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Europe/Brussels' })
      return ['2026-12-06T23:00:00Z', '2026-12-13T22:59:59Z'].map((value) => english.format(new Date(value)))
    })
    assert.equal(await panel.getByText(/^Reporting dates:/).textContent(), `Reporting dates: ${expectedDates.join(' – ')} (Europe/Brussels)`)
    await panel.getByText('66.7%', { exact: true }).waitFor()
    assert.equal(await panel.getByRole('progressbar', { name: 'View rate' }).getAttribute('value'), '2')
    assert.equal(await panel.getByRole('progressbar', { name: 'View rate' }).getAttribute('max'), '3')
    const viewedRow = table.getByRole('row', { name: /Synthetic Viewer/ })
    assert.equal(await viewedRow.getByRole('cell', { name: 'Viewed', exact: true }).count(), 1)
    assert.equal(await viewedRow.locator('time').getAttribute('datetime'), OPENED.toISOString())
    assert.match(await viewedRow.locator('time').innerText(), /16:05/)
    assert.match(await table.getByRole('row', { name: /student-2/ }).innerText(), /Viewed \(legacy marker\).*Original time unknown/s)
    await panel.getByText(/recap loading was not verified/).waitFor()
    assert.match(await table.getByRole('row', { name: /student-3/ }).innerText(), /Not recorded/)
    await panel.getByRole('combobox', { name: 'Show' }).selectOption('notRecorded')
    assert.equal(await table.getByRole('row').count(), 2)
    await panel.getByRole('combobox', { name: 'Show' }).selectOption('viewed')
    assert.equal(await table.getByRole('row').count(), 3)
    await panel.getByRole('combobox', { name: 'Recap week' }).selectOption(PREVIOUS)
    await panel.getByText('33.3%', { exact: true }).waitFor()
    const refresh = panel.getByRole('button', { name: 'Refresh', exact: true })
    const permissionCheck = owner.page.waitForResponse((response) => response.url() === 'https://api.github.com/repos/synthetic/study-benchmark' &&
      response.request().method() === 'GET')
    await refresh.click()
    await permissionCheck
    await panel.getByText('33.3%', { exact: true }).waitFor()
    api.admins.delete('student-3')
    await refresh.click()
    await panel.waitFor({ state: 'detached' })
    console.log(JSON.stringify({ label: 'Wrapped tracking storage and manual overview', openedPreferenceBytesAdded: Buffer.byteLength(api.files.get(viewerPath).text) - initialBytes,
      overviewRequests: overviewRequests.length, commits: api.messages.filter((message) => message === MESSAGE).length }))
  } finally { await owner.context.close() }

  const failing = makeFixture(FakeGitHub)
  failing.fail = (method) => method === 'PATCH' ? 500 : undefined
  const connection = await visit(failing)
  try {
    await connection.page.clock.setFixedTime(OPENED)
    await arrive(connection.page, 'Dashboard', true, failing, false)
    await launcher(connection.page).click()
    await story(connection.page).and(connection.page.locator('[data-recap-ready="true"]')).waitFor()
    await closeStory(connection.page)
    await replay(connection.page).waitFor()
    await connection.page.getByText(/Synchroniseren is nog niet gelukt/).waitFor()
    assert.equal(recording(failing, 'student-1'), undefined)
    failing.fail = undefined
    await connection.page.getByRole('button', { name: 'Opnieuw proberen', exact: true }).click()
    await until(() => recording(failing, 'student-1')?.[WEEK] === OPENED.toISOString(), 'Retry lost the actual opening time')
    assert.equal(failing.messages.filter((message) => message === MESSAGE).length, 1)
  } finally { await connection.context.close() }

  const archive = makeFixture(FakeGitHub)
  const november = 'entries/student-1/2026-11.json'
  const [archivedEntry] = archive.json(november)
  // Give W48 a reliable history baseline so the retry is for a complete story.
  archive.putRaw(november, JSON.stringify([{ ...archivedEntry, id: 'archive-coverage',
    start: '2026-11-18T08:00:00.000Z', end: '2026-11-18T10:00:00.000Z',
    createdAt: '2026-11-18T08:00:00.000Z', updatedAt: '2026-11-18T10:00:00.000Z' }, archivedEntry]))
  const older = await visit(archive)
  try {
    await older.page.addInitScript((instant) => {
      let now = instant
      Date.now = () => now
      window.setWrappedTestTime = (value) => { now = value }
    }, RELEASE - 60_000)
    await arrive(older.page, 'Dashboard', true, archive, false)
    await launcher(older.page).click()
    await until(() => typeof recording(archive, 'student-1')?.[PREVIOUS] === 'string', 'Previous week opening not tracked')
    await older.page.evaluate((instant) => {
      window.setWrappedTestTime(instant)
      window.dispatchEvent(new Event('pageshow'))
    }, RELEASE)
    archive.fail = (method) => method === 'PATCH' ? 500 : undefined
    await story(older.page).getByRole('button', { name: 'Weekarchief' }).click()
    await story(older.page).getByRole('button', { name: 'Oudere week' }).click()
    await story(older.page).and(older.page.locator('[data-recap-availability="ready"]')).waitFor()
    assert.equal(Number(await story(older.page).getAttribute('data-week-start')), Date.parse('2026-11-22T23:00:00Z'))
    await until(() => archive.calls.filter((call) => call.startsWith('PATCH ')).length >= 2, 'An actual archived opening did not start a write')
    await closeStory(older.page)
    await older.page.getByText(/Synchroniseren is nog niet gelukt/).waitFor()
    archive.fail = undefined
    await older.page.getByRole('button', { name: 'Opnieuw proberen', exact: true }).click()
    await until(() => typeof recording(archive, 'student-1')?.[EARLIER] === 'string', 'The actually opened archived week was not tracked')
    assert.ok(!Object.hasOwn(recording(archive, 'student-1'), WEEK), 'Archive playback never marks the newly published week as opened')
    await launcher(older.page).waitFor()
    assert.equal(await trophy(older.page, 'student-1', 'De Achtervolger').count(), 0)
  } finally { await older.context.close() }

  const warm = makeFixture(FakeGitHub)
  const returning = await visit(warm)
  try {
    await returning.page.clock.setFixedTime(OPENED)
    await arrive(returning.page, 'Dashboard', true, warm, false)
    await launcher(returning.page).waitFor()
    await arrive(returning.page, 'Settings', false, warm, false)
    await returning.page.getByRole('heading', { name: 'Settings', exact: true }).waitFor()
    await launcher(returning.page).waitFor({ state: 'detached' })
    warm.putRaw(viewerPath, JSON.stringify({ favoriteProjectIds: [], wrappedViews: { [WEEK]: OPENED.toISOString(), [PREVIOUS]: 'malformed' } }))
    warm.putRaw('preferences/student-2.json', JSON.stringify({ wrappedViews: { [WEEK]: null } }))
    const remoteBlob = warm.files.get(viewerPath).sha
    await returning.page.clock.setFixedTime(new Date(OPENED.getTime() + 21_000))
    await arrive(returning.page, 'Dashboard', false, warm, false)
    await until(() => warm.calls.some((call) => call.endsWith(`/git/blobs/${remoteBlob}`)), 'A warm Dashboard return did not refresh the remote state')
    await replay(returning.page).waitFor()
    assert.equal(await launcher(returning.page).count(), 0)
    await returning.page.getByRole('rowheader').filter({ hasText: 'student-2' }).locator('.lifetime-trophies').waitFor()
    await trophy(returning.page, 'student-2', 'Weekend Warrior').hover()
    await returning.page.getByRole('tooltip').filter({ hasText: 'zaterdag en zondag samen' }).waitFor()
    const period = returning.page.locator('.dashboard-head .range-trigger')
    await period.click()
    await returning.page.getByRole('button', { name: 'This month', exact: true }).click()
    await trophy(returning.page, 'student-2', 'Weekend Warrior').waitFor()
    await trophy(returning.page, 'student-1', 'De Achtervolger').waitFor()
    assert.deepEqual(warm.messages, ['wrapped: confirm published weekly trophies'], 'Recover the published awards without rewriting remote opening markers')
  } finally { await returning.context.close() }

  const worker = await visit(api, 'student-1')
  try {
    await arrive(worker.page, 'Settings', true, api, false)
    assert.equal(await worker.page.getByText('Weekly Wrapped Analytics', { exact: true }).count(), 0, 'Workers have no analytics')
  } finally { await worker.context.close() }
  console.log('Weekly Wrapped tracking: actual load, one commit, independent contexts, migration, retry, archive, new week and admin-only overview passed.')
}
