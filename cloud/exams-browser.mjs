// Run only against the dedicated disposable exam lab, freshly seeded.
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
const base = 'https://workaddict-study-exams.arne753.workers.dev'
const person = (page, login) =>
  page.locator('.team-person-cell').filter({
    has: page.locator(`.team-login[title="@${login}"]`),
  })
const label = (page, login) => person(page, login).locator('.next-exam')
const button = (where, name) => where.getByRole('button', { name, exact: true })
async function check(browser, mobile, theme) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 }
  const failures = []
  const open = async (as) => {
    const page = await browser.newPage({
      viewport,
      hasTouch: mobile,
      locale: 'en-US',
      colorScheme: theme,
      timezoneId: 'America/Los_Angeles',
    })
    page.setDefaultTimeout(15000)
    let privateReads = 0
    page.on('pageerror', (e) => failures.push(e.name))
    page.on('request', (req) => {
      if (!req.url().startsWith(base + '/') && !/^(data|blob):/.test(req.url()))
        failures.push('foreign origin')
      if (req.url() === base + '/api/exams') privateReads++
    })
    await page.addInitScript((theme) => localStorage.setItem('workaddict.theme', theme), theme)
    await page.goto(base + '/?as=' + as + '#/dashboard')
    await label(page, 'you').waitFor()
    await page.locator('.team-sync[data-live]').waitFor()
    assert.equal(privateReads, 0)
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
    return page
  }
  const page = await open('you')
  try {
    assert.match(await label(page, 'you').innerText(), /Thermodynamics/)
    assert.match(await label(page, 'sam').innerText(), /Today/)
    assert.equal(await label(page, 'alex').count(), 0)
    const kim = label(page, 'kim')
    const more = kim.locator('.exam-more')
    assert.equal(await more.innerText(), '+1')
    if (mobile) await more.tap()
    else await more.press('Enter')
    await kim.getByText('Dynamics', { exact: true }).waitFor()
    await more.press('Escape')
    await kim.locator('.exam-others').waitFor({ state: 'hidden' })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    assert.ok(
      await person(page, 'kim').evaluate((cell, mobile) => {
        const box = (selector) => cell.querySelector(selector).getBoundingClientRect()
        const name = box('.team-login'),
          exam = box('.next-exam'),
          outer = cell.getBoundingClientRect()
        return (
          exam.left >= outer.left &&
          exam.right <= outer.right + 1 &&
          (mobile ? exam.top >= name.bottom : exam.left >= name.right && exam.top < name.bottom)
        )
      }, mobile),
      'exam placement',
    )
    await button(page, 'My exams').click()
    const dialog = page.getByRole('dialog', { name: 'My exams' })
    await dialog.locator('.exam-item').first().waitFor()
    assert.equal(await dialog.locator('details').getAttribute('open'), null)
    await dialog.locator('summary').click()
    await dialog.getByText('Past exams (archived)').waitFor()
    assert.ok(
      await dialog.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth,
      ),
    )
    await button(dialog, 'Close').click()
    if (theme === 'light' && !mobile) await lifecycle(page, await open('alex'))
    assert.deepEqual(failures, [])
  } finally {
    await page.context().close()
  }
}

async function lifecycle(peer, owner) {
  const today = await label(peer, 'sam').locator('time').getAttribute('datetime')
  const later = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10)
  const dialog = owner.getByRole('dialog', { name: 'My exams' })
  const select = async (name) => {
    await button(dialog, 'Subject').click()
    assert.equal(await dialog.getByText('Thermodynamics').count(), 0)
    const search = dialog.getByRole('textbox', { name: /Search/ })
    await search.fill(name.slice(0, 4))
    await search.press('Enter')
    assert.ok(await search.isVisible())
    assert.ok(await search.isEnabled())
    await button(dialog, name).click()
  }
  const date = dialog.getByLabel('Exam date')
  const save = button(dialog, 'Save')
  const both = async (name, day) => {
    for (const page of [owner, peer]) {
      const exam = label(page, 'alex')
      await exam.getByText(name, { exact: true }).waitFor()
      await exam.locator(`time[datetime="${day}"]`).waitFor()
    }
  }
  try {
    await button(owner, 'My exams').click()
    await dialog.getByText('No upcoming exams.').waitFor()
    await select('Anatomy')
    await date.fill(today)
    let fail = true
    await owner.route('**/api/command', (route) => {
      if (fail && route.request().postDataJSON().cmd[0] === 'changeExam') {
        fail = false
        return route.abort()
      }
      return route.continue()
    })
    await owner.evaluate(() => window.dispatchEvent(new Event('offline')))
    await save.click()
    await dialog.getByRole('alert').waitFor()
    assert.ok(await button(dialog, 'Close').isEnabled())
    await owner.evaluate(() => window.dispatchEvent(new Event('online')))
    assert.equal(await date.inputValue(), today)
    assert.match(await button(dialog, 'Subject').innerText(), /Anatomy/)
    await button(dialog, 'Retry').click()
    await both('Anatomy', today)
    await select('Anatomy')
    await date.fill(today)
    await dialog.getByText('This subject already has an exam on that date.').waitFor()
    assert.ok(await save.isDisabled())
    await dialog.getByRole('button', { name: /^Edit Anatomy/ }).click()
    await date.fill(later)
    await select('Physiology')
    await save.click()
    await both('Physiology', later)
    await dialog.getByRole('button', { name: /^Delete Physiology/ }).click()
    await button(owner.getByRole('dialog', { name: 'Delete' }), 'Delete').click()
    await dialog.getByText('No upcoming exams.').waitFor()
    for (const page of [owner, peer]) await label(page, 'alex').waitFor({ state: 'hidden' })
  } finally {
    await owner.context().close()
  }
}

for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  try {
    for (const mobile of [false, true])
      for (const theme of ['light', 'dark']) {
        console.log(engine.name(), mobile ? 'mobile' : 'desktop', theme)
        await check(browser, mobile, theme)
      }
  } finally {
    await browser.close()
  }
}
