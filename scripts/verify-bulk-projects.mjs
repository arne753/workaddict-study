import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

export async function verifyBulkProjects({ fixture, visit, origin, arrive }) {
  const api = fixture()
  const groups = [['ir', 'Burgerlijken'], ['thk', 'Tandheelkundigen'], ['hw', 'Handelaars'], ['krw', 'Kinesisten'], ['ii', 'Industriëlen'], ['cr', 'Criminologen']]
    .map(([id, name], index) => ({ id, name, members: [`student-${index + 2}`], projectIds: [] }))
  const examples = ['Analyse III II', 'II Dynamica', 'Numerieke wiskunde II', 'Thermodynamica II', 'Statistiek II', 'CR Methodologie',
    'IR Programmeerlab', 'Biofysica THK', 'Praktijk KRW', 'Marketing HW', 'IR Richting II', 'Algemene studie', 'ZO Keuzewerk', 'Werkcollege ZO']
  const names = [...examples, ...Array.from({ length: 41 }, (_, index) => `Werkcollege ${String(index + 1).padStart(2, '0')} II`)]
  const palette = ['#3858c4', '#168f7a', '#b95e3b', '#a84376', '#7553ad', '#86711c']
  const projects = names.map((name, index) => ({ id: `project-${index}`, name, color: palette[index % palette.length], archived: false,
    ...(index === 0 ? { retainedMetadata: { legacy: true } } : {}) }))
  projects.push({ id: 'synthetic-subject', name: 'Synthetic subject', color: '#31588c', archived: false })
  groups.find(({ id }) => id === 'cr').projectIds.push('project-5')
  api.putRaw('workspace.json', JSON.stringify({ projects, tags: [], timeZone: 'Europe/Brussels', legacyMetadata: { retained: true },
    study: { groups, direct: [{ login: 'student-12', projectIds: ['project-0'] }],
      sharedProjectIds: projects.map(({ id }) => id).filter((id) => id !== 'project-5') } }))
  api.putRaw('roles.json', JSON.stringify({ roles: { 'student-2': 'leader' } }))
  api.admins.add('student-1')
  api.putRaw('preferences/student-2.json', JSON.stringify({ favoriteProjectIds: ['project-0', 'project-5'], privateFixtureFlag: true }))
  const paths = [...api.files.keys()].filter((path) => path.startsWith('entries/'))
  for (const [fileIndex, path] of paths.entries()) {
    api.putRaw(path, JSON.stringify(api.json(path).map((entry, index) => ({ ...entry, projectId: projects[(fileIndex + index) % projects.length].id }))))
  }
  const runningPath = 'timers/student-2.json'
  api.putRaw(runningPath, JSON.stringify({ ...api.json(runningPath), projectId: 'project-0' }))
  const preservedPaths = [...api.files.keys()].filter((path) => /^(entries|timers|preferences)\//.test(path))
  const originals = new Map(preservedPaths.map((path) => [path, api.files.get(path).sha]))
  const historyShas = new Set(paths.map((path) => api.files.get(path).sha))
  const stats = []
  const out = process.env.STUDY_BENCH_SCREENSHOTS
  if (out) await mkdir(out, { recursive: true })
  const screenshot = (page, name) => out && page.screenshot({ path: join(out, `${name}.png`), animations: 'disabled' })
  const button = (parent, name) => parent.getByRole('button', { name, exact: true })
  const row = (page, name) => page.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) })
  const writeWorkspace = 'PUT /repos/synthetic/study-benchmark/contents/workspace.json'
  const open = await visit(api, 'student-1', { viewport: { width: 1400, height: 900 } })
  try {
    const { page } = open
    await arrive(page, 'Projects', true, api, false)
    await row(page, 'Analyse III II').waitFor()
    await page.waitForLoadState('networkidle')

    async function apply(dialog, label, name) {
      const start = api.calls.length, commits = api.commits
      await button(dialog, label).click()
      await dialog.waitFor({ state: 'hidden' })
      const calls = api.calls.slice(start)
      const writes = calls.filter((path) => /^(PUT|POST|PATCH|DELETE) /.test(path))
      assert.deepEqual(writes, [writeWorkspace], name)
      assert.equal(api.commits - commits, 1, name)
      assert.equal(calls.filter((path) => path.includes('/git/blobs/') && historyShas.has(path.split('/').at(-1))).length, 0, name)
      stats.push({ label: name, requests: calls.length, writes: writes.length, historyBlobs: 0 })
    }

    await button(page, 'II').click()
    await button(page, 'Select all 47 matching').click()
    await page.getByText('47 matching projects · 47 selected', { exact: true }).waitFor()
    await screenshot(page, 'study-projects-bulk-selection')
    await button(page, 'Assign groups').click()
    let dialog = page.getByRole('dialog', { name: 'Assign groups' })
    await dialog.getByRole('combobox', { name: 'Operation' }).selectOption('auto')
    await dialog.getByText('Conflicting direction codes', { exact: true }).waitFor()
    await apply(dialog, 'Apply to 46 projects', '46 automatic exclusive assignments')
    let workspace = api.json('workspace.json')
    assert.equal(workspace.study.groups.find(({ id }) => id === 'ii').projectIds.length, 46)
    assert(workspace.study.sharedProjectIds.includes('project-10'))
    assert(!workspace.study.sharedProjectIds.includes('project-0'))
    assert.deepEqual(workspace.study.direct[0].projectIds, [])
    assert.equal(workspace.projects[0].retainedMetadata.legacy, true)

    await page.getByRole('checkbox', { name: 'Select Analyse III II' }).check()
    await button(page, 'Archive').click()
    dialog = page.getByRole('dialog', { name: 'Archive' })
    await apply(dialog, 'Apply to 1 project', 'archive without touching the timer')
    assert.equal(api.json(runningPath).projectId, 'project-0')
    await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('archived')
    await page.getByRole('checkbox', { name: 'Select Analyse III II' }).check()
    await button(page, 'Unarchive').click()
    await apply(page.getByRole('dialog', { name: 'Unarchive' }), 'Apply to 1 project', 'unarchive restores project access')
    assert.equal(api.json('preferences/student-2.json').favoriteProjectIds[0], 'project-0')

    await button(page, 'Reset filters').click()
    await button(page, 'Add projects in bulk').click()
    dialog = page.getByRole('dialog', { name: 'Add projects in bulk' })
    await dialog.getByRole('textbox', { name: 'Project names, one per line' }).fill('Mechanica IR\nAnatomie KRW\n\nEconomie HW\nAlgemene studie')
    await button(dialog, 'Preview').click()
    assert(await button(dialog, 'Create 5 projects').isDisabled())
    await button(dialog, 'Remove 1 blank row').click()
    await dialog.getByRole('textbox', { name: 'Project name, row 4' }).fill('Shared skills seminar')
    await dialog.getByRole('combobox', { name: 'Access, row 4' }).selectOption('shared')
    await screenshot(page, 'study-projects-bulk-creation-preview')
    await apply(dialog, 'Create 4 projects', 'four multi-direction projects')
    workspace = api.json('workspace.json')
    for (const [name, group] of [['Mechanica IR', 'ir'], ['Anatomie KRW', 'krw'], ['Economie HW', 'hw']]) {
      const id = workspace.projects.find((project) => project.name === name).id
      assert(workspace.study.groups.find((item) => item.id === group).projectIds.includes(id))
      assert(!workspace.study.sharedProjectIds.includes(id))
    }

    await button(page, 'Reset filters').click()
    await button(page, 'II').click()
    await page.getByRole('checkbox', { name: 'Select Analyse III II' }).check()
    await button(page, 'IR').click()
    await page.getByRole('checkbox', { name: 'Select IR Programmeerlab' }).check()
    await button(page, 'IR').click()
    const deleteHead = api.head
    const mark = api.calls.length
    await button(page, 'Permanently delete').click()
    dialog = page.getByRole('dialog', { name: 'Permanently delete' })
    const hidden = dialog.getByRole('checkbox', { name: /Include 1 selected project hidden/ })
    assert.equal(await hidden.isChecked(), false)
    await dialog.getByText('Stored entries', { exact: true }).waitFor()
    await hidden.check()
    await dialog.getByText(/Stop these timers/).waitFor()
    const expected = paths.flatMap((path) => api.json(path)).filter(({ projectId }) => ['project-0', 'project-6'].includes(projectId))
    await dialog.locator('dl div').filter({ hasText: 'Stored entries' }).getByText(String(expected.length), { exact: true }).waitFor()
    assert(await button(dialog, 'Permanently delete').isDisabled())
    assert.deepEqual(await dialog.locator('button').allTextContents(), ['Cancel', 'Permanently delete'])
    assert.equal(await dialog.getByRole('textbox').count(), 0)
    assert.match(await dialog.textContent(), /Preview only in GitHub workspaces/)
    assert.equal(api.head, deleteHead)
    const coldPreviewReads = api.calls.slice(mark).filter((path) => path.includes('/git/blobs/') && historyShas.has(path.split('/').at(-1))).length
    await screenshot(page, 'study-projects-bulk-deletion-preview')
    const retry = api.calls.length
    await button(dialog, 'Cancel').click()
    await button(page, 'Permanently delete').click()
    await dialog.getByText(/Stop these timers/).waitFor()
    const warmPreviewReads = api.calls.slice(retry).filter((path) => path.includes('/git/blobs/') && historyShas.has(path.split('/').at(-1))).length
    assert.equal(warmPreviewReads, 0, 'Reopening preview uses immutable blob cache')
    assert.equal(api.head, deleteHead)
    stats.push({ label: 'deletion preview only', coldHistoryBlobs: coldPreviewReads, repeatedHistoryBlobs: warmPreviewReads, writes: 0 })
    assert.deepEqual(preservedPaths.map((path) => [path, api.files.get(path).sha]), [...originals])
  } finally {
    await open.context.close()
  }

  const mobile = await visit(api, 'student-2', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const ordinary = await visit(api, 'student-3')
  try {
    await arrive(mobile.page, 'Projects', true, api, false)
    await button(mobile.page, 'II').tap()
    await mobile.page.getByRole('checkbox', { name: 'Select all projects on this page' }).tap()
    await button(mobile.page, 'Assign groups').waitFor()
    assert.equal(await button(mobile.page, 'Permanently delete').count(), 0)
    assert(await mobile.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await button(mobile.page, 'Add projects in bulk').tap()
    await mobile.page.getByRole('dialog', { name: 'Add projects in bulk' }).waitFor()
    assert(await mobile.page.evaluate(() => (document.querySelector('.modal')?.getBoundingClientRect().right ?? Infinity) <= innerWidth))
    await ordinary.page.goto(`${origin}/#/projects`)
    await ordinary.page.waitForURL('**/#/dashboard')
    assert.equal(await button(ordinary.page, 'Add projects in bulk').count(), 0)
  } finally {
    await mobile.context.close()
    await ordinary.context.close()
  }
  const demo = await visit(api, 'you', { signedOut: true })
  try {
    const { page } = demo
    const start = api.calls.length
    await page.goto(`${origin}/`)
    await page.getByRole('button', { name: /Try the demo/i }).first().click()
    await button(page.getByRole('dialog', { name: 'Welcome to Workaddict Study' }), 'No thanks').click()
    await arrive(page, 'Dashboard', false, api, false)
    await page.getByRole('button', { name: /^Range:/ }).click()
    await button(page, 'All time').click()
    const bar = button(page, 'Project breakdown for you')
    await bar.hover()
    const tip = page.getByRole('tooltip')
    await tip.getByText('Numerical Methods', { exact: true }).waitFor()
    const before = await tip.getByText('Numerical Methods', { exact: true }).count()
    assert.equal(before, 1)
    await arrive(page, 'Statistics', false, api, false)
    await page.getByRole('button', { name: /^Range:/ }).click()
    await button(page, 'All time').click()
    await page.getByRole('row').filter({ hasText: 'Numerical Methods' }).first().waitFor()
    await arrive(page, 'Projects', false, api, false)
    await page.getByRole('checkbox', { name: 'Select Numerical Methods' }).check()
    await button(page, 'Permanently delete').click()
    const dialog = page.getByRole('dialog', { name: 'Permanently delete' })
    await dialog.getByText('No running timers use these projects.').waitFor()
    assert.deepEqual(await dialog.locator('button').allTextContents(), ['Cancel', 'Permanently delete'])
    assert.equal(await dialog.getByRole('textbox').count(), 0)
    await screenshot(page, 'study-projects-permanent-delete-demo')
    await button(dialog, 'Permanently delete').click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await row(page, 'Numerical Methods').count(), 0)
    await arrive(page, 'Dashboard', false, api, false)
    await bar.hover()
    await tip.getByText('Dynamics', { exact: true }).waitFor()
    assert.equal(await tip.getByText('Numerical Methods', { exact: true }).count(), 0)
    await arrive(page, 'Statistics', false, api, false)
    await page.getByRole('row').filter({ hasText: 'Dynamics' }).first().waitFor()
    assert.equal(await page.getByRole('row').filter({ hasText: 'Numerical Methods' }).count(), 0)
    assert.equal(api.calls.length, start, 'Actual demo deletion makes no GitHub requests')
  } finally {
    await demo.context.close()
  }
  console.log('Chrome bulk project workflow passed (intercepted synthetic REST; 56 projects, 12 users and 11,520 entries).')
  for (const result of stats) console.log(JSON.stringify(result))
}
