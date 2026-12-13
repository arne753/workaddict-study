import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

const authenticated = (page) => page.getByLabel('Study time in period: 7:00', { exact: true })

export function realBlob(api, path, text) {
  const hash = createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest('hex')
  api.files.set(path, { sha: hash, text })
  api.blobs.set(hash, text)
  return hash
}

function report(api, previous, started, oversized) {
  const calls = api.calls.slice(previous)
  const historyIds = new Set([...api.files].flatMap(([path, value]) => path.startsWith('entries/') ? [value.sha] : []))
  const blobs = calls.filter((path) => path.includes('/git/blobs/'))
  const ids = blobs.map((path) => path.split('/').at(-1))
  return { ms: Math.round(performance.now() - started), requests: calls.length, blobs: blobs.length,
    historyBlobs: ids.filter((id) => historyIds.has(id)).length,
    oversizedHistoryBlobs: ids.filter((id) => oversized.has(id)).length }
}

export function readDiskMetadata(page, keys = false) {
  return page.evaluate(async (keys) => {
    const databases = indexedDB.databases ? await indexedDB.databases() : []
    if (!databases.some((item) => item.name === 'workaddict-private-study-v1')) return keys ? [] : 0
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('workaddict-private-study-v1')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const store = db.transaction('ciphertext').objectStore('ciphertext')
        const query = keys ? store.getAllKeys() : store.count()
        query.onsuccess = () => { db.close(); resolve(query.result) }
        query.onerror = () => { db.close(); reject(query.error) }
      }
    })
  }, keys)
}

async function primeDisk(page, minimum, api, oversized) {
  const started = performance.now()
  let stored = 0
  while (performance.now() - started < 10_000) {
    stored = await readDiskMetadata(page)
    if (stored >= minimum) return { stored, primeMs: Math.round(performance.now() - started) }
    await pause(80)
  }
  if (process.env.STUDY_BENCH_RESTART_DETAIL) {
    const saved = new Set((await readDiskMetadata(page, true)).map((key) => String(key).split(':').at(-1)))
    const fetched = new Set(api.calls.filter((call) => call.includes('/git/blobs/')).map((call) => call.split('/').at(-1)))
    const missing = [...api.files].filter(([path, { sha }]) => path.startsWith('entries/') && !oversized.has(sha) && !saved.has(sha))
    const members = new Map()
    for (const [path] of missing) {
      const login = path.split('/')[1]
      members.set(login, (members.get(login) ?? 0) + 1)
    }
    console.log(JSON.stringify({ label: 'Synthetic priming shortfall', missing: missing.length,
      requested: missing.filter(([, { sha }]) => fetched.has(sha)).length, filesPerMember: [...members.values()],
      months: [...new Set(missing.map(([path]) => path.split('/').at(-1)))].sort() }))
  }
  assert.fail(`Only ${stored} of ${minimum} eligible encrypted history files reached disk before restart`)
}

async function guardAfterRestart({ active, api, oversized }) {
  const { page } = active
  const previous = api.calls.length
  const path = 'entries/student-1/2026-10.json'
  const remaining = api.json(path).filter(({ start }) => start !== '2026-10-28T11:00:00Z')
  api.putRaw(path, JSON.stringify(remaining))
  realBlob(api, path, JSON.stringify(remaining))
  await page.reload()
  await page.getByLabel('Study time in period: 6:15', { exact: true }).waitFor()
  const changed = api.calls.slice(previous)
  const blobs = changed.filter((call) => call.includes('/git/blobs/'))
  const skippedBySize = blobs.filter((path) => oversized.has(path.split('/').at(-1))).length
  assert.ok(blobs.length - skippedBySize < 75, `Remote deletion must not reload the cacheable archive: saw ${blobs.length - skippedBySize} blob reads`)
  assert.equal(await authenticated(page).count(), 0, 'Deleted sessions do not return from disk')

  await page.getByRole('link', { name: 'Settings', exact: true }).click()
  const clear = page.getByRole('button', { name: 'Clear cached history' })
  await clear.click()
  await page.getByText(/previous disk cache won’t be reused/).waitFor()
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
  await page.getByLabel('Study time in period: 6:15', { exact: true }).waitFor()
  console.log(JSON.stringify({ label: 'Remote deletion and local clear verified', blobReads: blobs.length, oversizedHistoryBlobs: skippedBySize }))
}

async function rejectRevokedWorkspace({ active, api, origin }) {
  api.fail = (method, path) => method === 'GET' && path === '/repos/synthetic/study-benchmark' ? 404 : undefined
  const denied = await active.context.newPage()
  try {
    const calls = api.calls.length
    await denied.goto(`${origin}/#/dashboard`)
    await denied.getByText(/session has expired or was revoked on GitHub/).waitFor()
    assert.equal(await denied.getByRole('heading', { name: 'Dashboard', exact: true }).count(), 0)
    assert.ok(!api.calls.slice(calls).some((call) => call.includes('/git/blobs/')), 'Revoked access never reaches private blob reads')
  } finally { await denied.close() }
  console.log('Encrypted cache browser check: revoked access does not render private history even with reusable ciphertext present.')
}

export async function verifyStudyRestart({ dashboardFixture, dashboardDate, visit, origin, samples, diskLimits, launch }) {
  const root = await realpath(tmpdir())
  const expectCache = Boolean(diskLimits)
  const results = []
  for (let sample = 0; sample < samples; sample += 1) {
    const profile = await mkdtemp(join(root, 'workaddict-synthetic-restart-'))
    const api = dashboardFixture()
    api.admins.add('student-1')
    for (const [path, { text }] of api.files) realBlob(api, path, text)
    const history = new Map([...api.files].flatMap(([path, value]) => path.startsWith('entries/') ? [[value.sha, value.text]] : []))
    const oversized = new Set(diskLimits ? [...history].flatMap(([sha, text]) =>
      Buffer.byteLength(text) > diskLimits.MAX_BLOB_BYTES ? [sha] : []) : [])
    const eligible = diskLimits ? Math.min(history.size - oversized.size, diskLimits.MAX_CACHE_BLOBS) : 0
    const seed = await visit(api, 'student-1', { period: 'thisWeek', seedOnce: true, browserContext: await launch(profile) })
    let primed
    try {
      await seed.page.clock.setFixedTime(dashboardDate)
      await seed.page.goto(`${origin}/#/settings`)
      await seed.page.getByRole('button', { name: 'Save as a workspace', exact: true }).click()
      await seed.page.getByText('Enabled on this device', { exact: true }).waitFor()
      await seed.page.goto(`${origin}/#/dashboard`)
      await authenticated(seed.page).waitFor()
      if (expectCache) primed = await primeDisk(seed.page, eligible, api, oversized)
    } finally { await seed.context.close() }

    let active
    try {
      active = await visit(api, 'student-1', { period: 'thisWeek', signedOut: true, browserContext: await launch(profile) })
      const { page } = active
      await page.clock.setFixedTime(dashboardDate)
      const previous = api.calls.length
      const started = performance.now()
      await page.goto(`${origin}/#/dashboard`)
      await authenticated(page).waitFor()
      const observed = report(api, previous, started, oversized)
      assert.equal(await page.evaluate(() => sessionStorage.getItem('workaddict.session')), null)
      const initial = api.calls.slice(previous)
      assert.ok(initial.includes('GET /user') && initial.includes('GET /repos/synthetic/study-benchmark'), 'Startup includes current identity and repository access validation')
      assert.equal(await page.locator('.dashboard-head .range-trigger strong').innerText(), 'This week')
      assert.deepEqual(await page.evaluate(() => window.dashboardFrames.filter((frame) =>
        frame.preset !== 'This week' || (frame.duration !== undefined && frame.duration !== '7:00'))), [], 'No incorrect startup frame')
      if (expectCache) {
        assert.equal(observed.oversizedHistoryBlobs, oversized.size, 'Oversized history safely falls back to the network')
        const cacheableReads = observed.historyBlobs - observed.oversizedHistoryBlobs
        assert.ok(cacheableReads < 65, `Expected reusable encrypted history, received ${cacheableReads} cache-eligible blob reads in ${observed.ms} ms`)
      }
      results.push({ ...observed, primed, eligible })
      if (process.env.STUDY_BENCH_RESTART_DETAIL) {
        const missed = new Set(initial.filter((call) => call.includes('/git/blobs/')).map((call) => call.split('/').at(-1)))
        const byMember = new Map()
        const byMonth = new Map()
        for (const [path, { sha }] of api.files) if (path.startsWith('entries/') && missed.has(sha)) {
          const [, login, month] = path.split('/')
          byMember.set(login, (byMember.get(login) ?? 0) + 1)
          byMonth.set(month, (byMonth.get(month) ?? 0) + 1)
        }
        console.log(JSON.stringify({ label: 'Restart history misses in the synthetic fixture', members: [...byMember.values()],
          months: [...byMonth.keys()].sort() }))
      }
      if (expectCache && sample === 0) await guardAfterRestart({ active, api, oversized })
      if (expectCache && sample === 1) await rejectRevokedWorkspace({ active, api, origin })
      if (expectCache && sample === 0) {
        await active.context.close()
        active = await visit(api, 'student-1', { period: 'thisWeek', signedOut: true, browserContext: await launch(profile) })
        await active.page.clock.setFixedTime(dashboardDate)
        const missFrom = api.calls.length
        const missAt = performance.now()
        await active.page.goto(`${origin}/#/dashboard`)
        await active.page.getByLabel('Study time in period: 6:15', { exact: true }).waitFor()
        const miss = report(api, missFrom, missAt, oversized)
        assert.ok(miss.historyBlobs > 200, 'A cleared disk generation reads history from the authorized network')
        console.log(JSON.stringify({ label: 'Saved-session restart after clear (cache miss)', ...miss }))
      }
    } finally {
      await active?.context.close()
      const target = await realpath(profile)
      if (dirname(target) === root && basename(target).startsWith('workaddict-synthetic-restart-') && relative(root, target)) {
        await rm(target, { recursive: true, retryDelay: 70, force: true, maxRetries: 3 })
      }
    }
  }
  const middle = (results.length - 1) / 2
  const median = Object.fromEntries(['ms', 'requests', 'blobs', 'historyBlobs', 'oversizedHistoryBlobs'].map((key) => {
    const sorted = results.map((result) => result[key]).sort((first, second) => first - second)
    return [key, (sorted[Math.floor(middle)] + sorted[Math.ceil(middle)]) / 2]
  }))
  console.log(JSON.stringify({ label: expectCache ? 'Saved-session restart with validated encrypted cache' : 'Saved-session restart baseline',
    runs: results, median }))
}
