import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { readDiskMetadata, realBlob } from './verify-study-restart.mjs'

const home = 'study-benchmark'
const second = 'second-study-workspace'
const owner = 'synthetic'
const projectId = 'synthetic-shared-subject'
const firstLogin = 'student-1'
const secondLogin = 'student-2'
const repoPath = (name) => `/repos/${owner}/${name}`
const token = (login) => `local-benchmark-${login}`

function makeWorkspace(FakeGitHub, name, firstEnd) {
  const api = new FakeGitHub(owner, name)
  api.users = { [token(firstLogin)]: firstLogin, [token(secondLogin)]: secondLogin }
  if (name === home) api.admins.add(firstLogin)
  const write = (file, value) => {
    const text = JSON.stringify(value)
    api.putRaw(file, text)
    return realBlob(api, file, text)
  }
  const record = (login, start, end) => ({
    id: `${login}-${start}`, login, description: 'Synthetic scope test', projectId, tagIds: [],
    start, end, createdAt: start, updatedAt: end,
  })
  write('tracker.json', { schemaVersion: 1, createdAt: '2026-09-01T00:00:00Z' })
  write('workspace.json', { projects: [{ id: projectId, name, color: '#4f46e5', archived: false }], tags: [], timeZone: 'UTC' })
  const shared = [firstLogin, secondLogin].map((login) => write(`entries/${login}/2026-09.json`, [
    record(login, '2026-09-07T10:00:00Z', '2026-09-07T10:30:00Z'),
  ]))
  const recent = [
    write(`entries/${firstLogin}/2026-10.json`, [record(firstLogin, '2026-10-28T09:00:00Z', firstEnd)]),
    write(`entries/${secondLogin}/2026-10.json`, [record(secondLogin, '2026-10-27T13:00:00Z', '2026-10-27T13:45:00Z')]),
  ]
  return { api, shared, history: [...shared, ...recent] }
}

async function seedTab(page, origin, date, login, name) {
  const repo = `${owner}/${name}`
  await page.addInitScript(({ origin, login, repo, token }) => {
    if (location.origin !== origin || sessionStorage.getItem('scope-session-seeded')) return
    sessionStorage.setItem('scope-session-seeded', 'true')
    sessionStorage.setItem('workaddict.session', JSON.stringify({ mode: 'github', repo, branch: 'main', token }))
    localStorage.setItem(`workaddict.dashboard-period:${JSON.stringify([repo, 'main', login])}`, JSON.stringify({ preset: 'thisWeek' }))
  }, { origin, login, repo, token: token(login) })
  await page.clock.setFixedTime(date)
}

async function saveProfile(page, origin) {
  await page.goto(`${origin}/#/settings`)
  await page.getByRole('button', { name: 'Save as a workspace', exact: true }).click()
  await page.getByText('Enabled on this device', { exact: true }).waitFor()
}

async function checkDashboard(page, login, duration) {
  const row = page.locator('.team-now tbody .study-team-row').filter({ has: page.locator('.team-login', { hasText: login }) })
  await row.getByLabel(`Study time in period: ${duration}`, { exact: true }).waitFor()
}

async function pickWorkspace(page, name) {
  await page.locator('[data-tour="workspace"]').click()
  await page.getByRole('menuitemradio', { name: new RegExp(name) }).click()
}

async function waitForWorkspace(page, name) {
  await page.getByRole('button', { name: new RegExp(name) }).and(page.locator('[data-tour="workspace"]')).waitFor()
}

function historyReads(transport, since, name, shas) {
  const prefix = `GET ${repoPath(name)}/git/blobs/`
  const seen = new Set(transport.calls.slice(since).filter((call) => call.startsWith(prefix)))
  return shas.filter((sha) => seen.has(prefix + sha)).length
}

async function waitForDiskCount(page, count) {
  const end = performance.now() + 8_000
  while (performance.now() < end) {
    if (await readDiskMetadata(page) === count) return
    await pause(80)
  }
  assert.fail(`Expected ${count} encrypted history files, received ${await readDiskMetadata(page)}`)
}

export async function verifyStudyCacheIsolation({ FakeGitHub, visit, origin, dashboardDate }) {
  const primary = makeWorkspace(FakeGitHub, home, '2026-10-28T10:30:00Z')
  const other = makeWorkspace(FakeGitHub, second, '2026-10-28T12:15:00Z')
  assert.deepEqual(primary.shared, other.shared, 'Two repositories expose the same authorized immutable blob IDs')
  const transport = { calls: [], callTimes: [], selectRepository: (path) =>
    path === repoPath(second) || path.startsWith(`${repoPath(second)}/`) ? other.api : primary.api }

  const { context, page: first } = await visit(transport, firstLogin, { signedOut: true })
  try {
    await seedTab(first, origin, dashboardDate, firstLogin, home)
    await saveProfile(first, origin)
    await first.goto(`${origin}/#/dashboard`)
    await checkDashboard(first, firstLogin, '1:30')
    await waitForDiskCount(first, 4)
    await first.close()

    const switched = await context.newPage()
    await seedTab(switched, origin, dashboardDate, firstLogin, second)
    const otherFrom = transport.calls.length
    await saveProfile(switched, origin)
    await switched.goto(`${origin}/#/dashboard`)
    await checkDashboard(switched, firstLogin, '3:15')
    assert.equal(historyReads(transport, otherFrom, second, other.history), 4, 'A different repository cannot reuse the first workspace cache')
    await waitForDiskCount(switched, 8)

    const switchBackFrom = transport.calls.length
    await pickWorkspace(switched, home)
    await waitForWorkspace(switched, home)
    await switched.getByRole('link', { name: 'Dashboard', exact: true }).click()
    await checkDashboard(switched, firstLogin, '1:30')
    assert.equal(historyReads(transport, switchBackFrom, home, primary.history), 0, 'Back on the authorized original profile, all encrypted history can be reused')
    await pickWorkspace(switched, second)
    await waitForWorkspace(switched, second)
    await switched.getByRole('link', { name: 'Dashboard', exact: true }).click()
    await checkDashboard(switched, firstLogin, '3:15')

    const replacement = await context.newPage()
    await seedTab(replacement, origin, dashboardDate, secondLogin, home)
    const accountFrom = transport.calls.length
    await saveProfile(replacement, origin)
    await replacement.goto(`${origin}/#/dashboard`)
    await checkDashboard(replacement, secondLogin, '0:45')
    assert.equal(historyReads(transport, accountFrom, home, primary.history), 4, 'The same private repository cannot reuse another account’s cache')
    await waitForDiskCount(replacement, 12)
    await replacement.close()

    primary.api.fail = (method, path) => method === 'GET' && path === repoPath(home) ? 404 : undefined
    const deniedFrom = transport.calls.length
    await pickWorkspace(switched, home)
    await switched.getByText(/this workspace could not be opened/i).waitFor({ timeout: 10_000 })
    await checkDashboard(switched, firstLogin, '3:15')
    assert.ok(transport.calls.slice(deniedFrom).includes(`GET ${repoPath(home)}`), 'Switching profiles checks current repository access')
    assert.equal(historyReads(transport, deniedFrom, home, primary.history), 0, 'Revoked access never reaches private blob reads')
    await waitForDiskCount(switched, 12)

    const tabOnly = await context.newPage()
    await seedTab(tabOnly, origin, dashboardDate, firstLogin, second)
    await tabOnly.goto(`${origin}/#/dashboard`)
    await checkDashboard(tabOnly, firstLogin, '3:15')
    await tabOnly.locator('[data-tour="workspace"]').click()
    await tabOnly.getByRole('menuitem', { name: 'Sign out', exact: true }).click()
    await tabOnly.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor({ state: 'hidden' })
    await waitForDiskCount(tabOnly, 0)

    await switched.getByRole('link', { name: 'Statistics', exact: true }).click()
    const total = switched.locator('.kpis .value').first()
    await total.getByText('4:00', { exact: true }).waitFor()
    const editedPath = `entries/${firstLogin}/2026-10.json`
    const text = JSON.stringify(other.api.json(editedPath).map((entry) => ({ ...entry, end: '2026-10-28T12:45:00Z' })))
    other.api.putRaw(editedPath, text)
    const sha = realBlob(other.api, editedPath, text)
    const editFrom = transport.calls.length
    await switched.clock.setFixedTime(new Date(dashboardDate.getTime() + 3_000))
    await switched.getByRole('button', { name: 'Refresh statistics', exact: true }).click()
    await total.getByText('4:30', { exact: true }).waitFor({ timeout: 10_000 })
    assert.equal(historyReads(transport, editFrom, second, [sha]), 1, 'The older authorized tab still reads legitimate remote edits')
    for (let check = 0; check < 5; check += 1) {
      await pause(80)
      assert.equal(await readDiskMetadata(switched), 0, 'An already-open tab cannot refill the invalidated disk generation')
    }
    assert.ok(transport.calls.every((call) => call.startsWith('GET ')), 'Switching and signing out do not write to GitHub')
    console.log('Encrypted cache browser scope: workspace and account isolation, authorized switch reuse, revoked switch, sign-out purge and stale-tab write fencing passed.')
  } finally {
    await context.close()
  }
}
