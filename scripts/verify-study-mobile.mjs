import assert from 'node:assert/strict'

const at = new Date('2026-12-21T12:00:00Z')
const manager = 'student-1'
const worker = 'student-2'
const projectId = 'synthetic-subject'
const memo = 'Synthetic thermodynamics lab notes'
const memoWords = 4

function fixture(FakeGitHub, opened) {
  const api = new FakeGitHub('synthetic', 'study-benchmark')
  api.calls = []
  api.callTimes = []
  api.admins.add(manager)
  api.putRaw('tracker.json', JSON.stringify({ schemaVersion: 1, createdAt: at.toISOString() }))
  api.putRaw('workspace.json', JSON.stringify({ projects: [{ id: projectId, name: 'Synthetic thermodynamics', color: '#0e9688', archived: false }],
    timeZone: 'Europe/Brussels', tags: [] }))
  for (const [login, description] of [[manager, memo], [worker, 'Review']]) {
    api.users[`local-benchmark-${login}`] = login
    const entry = (day) => {
      const start = `2026-12-${day}T08:00:00Z`, end = `2026-12-${day}T${login === worker && day === '16' ? '08:45' : '09:00'}:00Z`
      return { id: `${login}-${day}`, login, description, projectId, tagIds: [], start, end, createdAt: start, updatedAt: end }
    }
    const earlier = entry('02')
    api.putRaw(`entries/${login}/2026-12.json`, JSON.stringify([
      { ...earlier, end: '2026-12-02T08:15:00Z' },
      { ...earlier, id: `${earlier.id}-later`, start: '2026-12-02T10:00:00Z', end: '2026-12-02T10:45:00Z' },
      ...['16', '21'].map(entry),
    ]))
  }
  api.putRaw(`timers/${worker}.json`, JSON.stringify({ id: 'running-worker', login: worker, projectId,
    start: '2026-12-21T11:30:00Z', description: 'Active practice', tagIds: [] }))
  api.putRaw(`preferences/${worker}.json`, JSON.stringify({ favoriteProjectIds: [], wrappedViews: { '2026-W51': at.toISOString() } }))
  if (opened) api.putRaw(`preferences/${manager}.json`, JSON.stringify({ favoriteProjectIds: [], wrappedViews: { '2026-W51': at.toISOString() } }))
  return api
}

async function checkTrackerGroup(page, touch, verifyExpanded) {
  const label = /Synthetic thermodynamics.*2 sessions.*1:00/
  const toggle = page.getByRole('button', { name: label })
  await page.waitForFunction((pattern) => [...document.querySelectorAll('.entry-group-toggle')].some((button) =>
    new RegExp(pattern).test(button.textContent ?? '') && button.getAttribute('aria-expanded') === 'false' &&
    button.getBoundingClientRect().height >= 44), label.source)
  if (touch) await toggle.tap()
  else await toggle.press('Enter')
  const sessions = page.locator('.entry-group-sessions').filter({ has: page.getByRole('button', { name: 'Edit duration' }) })
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  assert.deepEqual(await sessions.locator('.entry-duration').allTextContents(), ['0:45', '0:15'])
  assert.equal(await sessions.getByRole('button', { name: 'Delete', exact: true }).count(), 2)
  await verifyExpanded()
  if (touch) await toggle.tap()
  else await toggle.click()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
}

export async function verifyStudyMobile({ FakeGitHub, visit, origin, device }) {
  const errors = []
  for (const viewportWidth of [320, 375, 390, 430]) for (const colorScheme of ['light', 'dark']) for (const login of [manager, worker]) {
    const scenario = `${viewportWidth}px ${colorScheme} ${login}`
    const checkPublication = viewportWidth === 320 && colorScheme === 'light' && login === manager
    const api = fixture(FakeGitHub, !checkPublication)
    let context
    try {
      const session = await visit(api, login, { ...device, viewport: { width: viewportWidth, height: 844 },
        colorScheme, period: 'thisMonth', reducedMotion: 'reduce' })
      const { page } = session
      context = session.context
      page.setDefaultTimeout(12_000)
      page.on('pageerror', (error) => errors.push(new Error(`${scenario}: browser exception`, { cause: error })))
      await page.addInitScript(() => localStorage.setItem('workaddict.tour', JSON.stringify({ status: 'declined', laterCount: 0 })))
      await page.clock.setFixedTime(at)
      await page.goto(`${origin}/#/`)
      const nav = page.locator('.bottom-nav')
      const button = (name) => page.getByRole('button', { name, exact: true })
      const heading = (name) => page.getByRole('heading', { name, exact: true, level: 1 })
      const fits = async (label) => {
        const sizes = await page.evaluate(() => {
          const { clientWidth, scrollWidth } = document.documentElement
          const header = document.querySelector('.header')
          const headerOverflow = header ? header.scrollWidth - header.clientWidth : 0
          const culprits = scrollWidth > clientWidth ? [...document.querySelectorAll('.header *, main *, .bottom-nav *')].filter((node) => {
            if (node.getBoundingClientRect().right <= clientWidth + 1) return false
            for (let ancestor = node.parentElement; ancestor; ancestor = ancestor.parentElement) {
              if (getComputedStyle(ancestor).overflowX !== 'visible') return false
            }
            return true
          }).slice(0, 10).map((node) => [node, node.parentElement, node.parentElement?.parentElement]
            .filter(Boolean).map((part) => `${part.tagName}.${part.getAttribute('class') ?? ''}`).reverse().join(' > ')) : []
          return { clientWidth, scrollWidth, culprits, headerOverflow }
        })
        const { headerOverflow, ...pageWidth } = sizes
        const description = `${scenario}: ${label}`
        try {
          assert.deepEqual(pageWidth, { clientWidth: viewportWidth, scrollWidth: viewportWidth, culprits: [] }, `${description} must fit the page`)
          assert.ok(headerOverflow <= 1, `${description} header overflow: ${headerOverflow}px`)
        } catch (error) { errors.push(error) }
      }
      await heading('Tracker').waitFor()
      await fits('Tracker')
      await checkTrackerGroup(page, true, () => fits('Tracker expanded sessions'))
      const dashboard = nav.getByRole('link', { name: 'Dashboard', exact: true })
      await page.waitForFunction((expectedWidth) => {
        const link = document.querySelector('.bottom-nav a[href="#/dashboard"]')
        if (!link) return false
        const { width, height, left, right, top, bottom } = link.getBoundingClientRect()
        return width >= 44 && height >= 44 && left >= 0 && right <= expectedWidth &&
          link.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
      }, viewportWidth)
      assert.equal(await dashboard.locator('span').innerText(), 'Dashboard')
      await dashboard.tap()
      await heading('Dashboard').waitFor()
      const leaderboard = page.locator('.team-table')
      const person = leaderboard.getByRole('row').filter({ has: button(`Project breakdown for ${worker}`) })
      await person.waitFor()
      assert.match(await person.innerText(), /#1.*student-2.*Active practice.*0:30:00.*3:15/s)
      await button(`Project breakdown for ${worker}`).tap()
      await page.getByRole('tooltip').getByText('Synthetic thermodynamics', { exact: true }).waitFor()
      await heading('Dashboard').tap()
      const babbelaar = button('De Babbelaar')
      const doorzetter = button('De Doorzetter')
      if (checkPublication) {
        const observer = await visit(api, worker, { ...device, viewport: { width: viewportWidth, height: 844 }, period: 'thisMonth' })
        try {
          observer.page.setDefaultTimeout(12_000)
          await observer.page.addInitScript(() => localStorage.setItem('workaddict.tour', JSON.stringify({ status: 'declined', laterCount: 0 })))
          await observer.page.clock.setFixedTime(at)
          await observer.page.goto(`${origin}/#/dashboard`)
          await observer.page.getByRole('button', { name: 'De Achtervolger', exact: true }).waitFor()
          const publicAward = observer.page.getByRole('button', { name: 'De Babbelaar', exact: true })
          assert.equal(await publicAward.count(), 0, 'The Worker cannot see the unopened award even after other trophies load')
          // Hold the opening's ledger refresh to exercise the action under a pending tap.
          let releaseLedger
          const heldLedger = new Promise((resolve) => { releaseLedger = resolve })
          const ledgerPath = 'wrapped/awards.json'
          const isLedgerRead = (method, path) => method === 'GET' &&
            path.endsWith(`/git/blobs/${api.files.get(ledgerPath)?.sha}`) &&
            api.json(ledgerPath)?.babbelaarWords?.['2026-W51']?.includes(manager)
          api.waitForRequest = async (method, path) => {
            if (isLedgerRead(method, path)) await heldLedger
          }
          const dialog = page.locator('.wrapped-dialog')
          try {
            await Promise.all([
              page.waitForRequest((request) => isLedgerRead(request.method(), new URL(request.url()).pathname)),
              button('Bekijk mijn Wrapped').tap(),
            ])
            const verifying = dialog.and(page.locator('[data-recap-availability="provisional"]'))
            await verifying.waitFor()
            assert.equal(await verifying.getByRole('button', { name: 'Gereed', exact: true }).count(), 0)
            const pendingNext = verifying.getByRole('button', { name: 'Volgende', exact: true })
            assert.equal(await pendingNext.isDisabled(), true)
          } finally {
            releaseLedger()
            delete api.waitForRequest
          }
          const story = dialog.and(page.locator('[data-recap-availability="ready"]'))
          await story.waitFor()
          const award = story.locator('[data-award="babbelaar"]')
          const next = story.getByRole('button', { name: 'Volgende', exact: true })
          for (let step = 0; step < 24 && !(await award.isVisible()); step++) await next.tap()
          assert.equal(await award.locator('.wrapped-award-stat').innerText(), String(memoWords))
          await next.tap()
          const persistence = story.locator('[data-award="doorzetter"]')
          assert.equal(await persistence.locator('.wrapped-award-stat').innerText(), '15')
          assert.match(await persistence.innerText(), /minder anderen tegelijk studeren/)
          await story.locator('.wrapped-close').tap()
          await babbelaar.waitFor()
          await observer.page.reload()
          await publicAward.waitFor()
          await observer.page.getByRole('button', { name: 'De Doorzetter', exact: true }).waitFor()
        } finally { await observer.context.close() }
      }
      await babbelaar.waitFor()
      await babbelaar.tap()
      await page.getByRole('tooltip').getByText(new RegExp(`${memoWords}.*woorden`)).waitFor()
      await heading('Dashboard').tap()
      await doorzetter.tap()
      await page.getByRole('tooltip').getByText(/15 punten voor studeren/).waitFor()
      await heading('Dashboard').tap()
      if (checkPublication) {
        await page.getByRole('button', { name: /Lifetime trophies.*student-1/ }).tap()
        await page.getByRole('tooltip').getByText('De Doorzetter', { exact: true }).waitFor()
      }
      await heading('Dashboard').tap()
      await fits('Dashboard')

      await nav.getByRole('link', { name: 'Statistics', exact: true }).tap()
      await page.locator('.stats-project-details').getByLabel('Sort projects').waitFor()
      await page.locator('#stats-range').tap()
      await button('This month').tap()
      await button('Export').tap()
      await page.getByRole('menuitem', { name: 'Excel (.xlsx)' }).waitFor()
      await page.keyboard.press('Escape')
      await fits('Statistics')

      await nav.getByRole('link', { name: 'Calendar', exact: true }).tap()
      await page.locator('.time-grid-scroll').waitFor()
      await fits('Calendar week')
      const showDescriptions = page.getByRole('switch', { name: 'Show descriptions' })
      const block = page.locator('.calendar-session').first()
      const blockAppearance = () => block.evaluate((element) => {
        const { backgroundColor, boxShadow } = getComputedStyle(element)
        return {
          x: element.offsetLeft, y: element.offsetTop,
          width: element.offsetWidth, height: element.offsetHeight,
          backgroundColor, boxShadow, title: element.title, label: element.getAttribute('aria-label'),
        }
      })
      const switchBox = await showDescriptions.boundingBox()
      assert(switchBox && switchBox.height >= 44 && switchBox.x >= 0 && switchBox.x + switchBox.width <= viewportWidth)
      const checkDescriptionOpacity = async (opacity) => {
        assert.equal(await block.locator('.calendar-entry-description').evaluate((label) => getComputedStyle(label).opacity), opacity)
        const meta = block.locator('.calendar-session-meta')
        assert.equal(await meta.evaluate((label) => getComputedStyle(label).opacity), '1')
        assert.match(await meta.innerText(), /Synthetic thermodynamics\s+1:00/)
      }
      const weekAppearance = await blockAppearance()
      assert.match(weekAppearance.title, /Synthetic thermodynamics/)
      assert.equal(await showDescriptions.getAttribute('aria-checked'), 'true')
      await checkDescriptionOpacity('1')
      await showDescriptions.tap()
      await checkDescriptionOpacity('0')
      assert.deepEqual(await blockAppearance(), weekAppearance)
      const view = page.locator('.calendar-controls select').nth(1)
      await view.selectOption('day')
      await page.locator('.time-grid-single').waitFor()
      await fits('Calendar day')
      assert.equal(await showDescriptions.getAttribute('aria-checked'), 'false')
      await checkDescriptionOpacity('0')
      const dayAppearance = await blockAppearance()
      await block.press('Enter')
      const details = page.getByRole('dialog', { name: 'Entry details' })
      await details.waitFor()
      await details.getByRole('button', { name: 'Close' }).tap()
      await showDescriptions.tap()
      await checkDescriptionOpacity('1')
      assert.deepEqual(await blockAppearance(), dayAppearance)
      await view.selectOption('month')
      await page.locator('.calendar-month-scroll').waitFor()
      await fits('Calendar month')

      const secondary = async (name) => {
        if (login === manager) {
          const more = nav.getByRole('button', { name: 'More', exact: true })
          await more.press('Enter')
          const link = nav.getByRole('menuitem', { name, exact: true })
          await link.press('Enter')
          await heading(name).waitFor()
          assert.equal(await more.evaluate((trigger) => document.activeElement === trigger), true)
        } else await nav.getByRole('link', { name, exact: true }).tap()
        await heading(name).waitFor()
        await fits(name)
      }
      await secondary('Settings')
      if (login === manager) {
        await secondary('Projects')
        await secondary('People')
      } else assert.equal(await nav.getByRole('button', { name: 'More', exact: true }).count(), 0)
    } catch (error) {
      errors.push(new Error(scenario, { cause: error }))
    } finally {
      await context?.close().catch((error) => errors.push(new Error(`${scenario}: context cleanup`, { cause: error })))
    }
  }
  const desktop = await visit(fixture(FakeGitHub, true), manager, { viewport: { width: 1280, height: 900 }, locale: 'en-US' })
  try {
    const { page } = desktop
    await page.addInitScript(() => localStorage.setItem('workaddict.tour', JSON.stringify({ status: 'declined', laterCount: 0 })))
    await page.clock.setFixedTime(at)
    await page.goto(`${origin}/#/`)
    await checkTrackerGroup(page, false, async () => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 1280)
    })
  } finally { await desktop.context.close() }
  if (errors.length) throw new AggregateError(errors, 'Mobile browser regressions')
  console.log('Mobile: 16 scenarios across 320/375/390/430 CSS px, light/dark, Administrator/Worker. Tracker disclosure also checked at 1280px.')
}
