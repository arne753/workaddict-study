// Compare identical adapter calls and a fixed simulated network. No GitHub
// requests, no browser token, no Cloudflare requests.
import { setTimeout as wait } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'
import { brotliCompressSync } from 'node:zlib'
import { bundle, database, importSql, synthetic, verify, ensure } from './tools.mjs'
const { createGitHubAdapter } = await bundle('src/storage/github/githubAdapter.ts')
const { FakeGitHub } = await bundle('src/storage/github/fakeGitHub.ts')
const { StudySpace } = await bundle('cloud/src/index.ts')
const { cloudAdapter } = await bundle('src/features/data/cloud.ts', { MODE: 'study-d1' })
const fixed = Date.UTC(2026, 11, 29, 23, 59)
for (const n of [10, 15, 30, 50]) {
  const snap = synthetic(n, 365, 2, fixed)
  const db = database()
  db.raw.exec(importSql(snap))
  const { sessions, bytes } = await verify(db, snap)
  const base = database()
  base.raw.exec(importSql(synthetic(n, 0, 2, fixed)))
  const overhead =
    base.prepare('PRAGMA page_size').first().page_size *
    base.prepare('PRAGMA page_count').first().page_count
  const projected = [1, 3, 5, 10].map((years) =>
    Number(((overhead + years * (bytes - overhead)) / 1e6).toFixed(2)),
  )
  console.log({ n, sessions, bytes, overhead, projected })
  db.raw.close()
  base.raw.close()
}
const snapshot = synthetic(12, 365, 1, fixed)
const text = JSON.stringify(snapshot.files)
console.log({ rawJSON: Buffer.byteLength(text), brotli: brotliCompressSync(text).length })
const latency = 30
for (const provider of ['GitHub', 'Cloudflare']) {
  const samples = []
  for (let trial = 0; trial < 3; trial++) {
    let requests = 0,
      adapter
    const db = database()
    if (provider === 'GitHub') {
      const fake = new FakeGitHub('synthetic', 'study')
      fake.users = Object.fromEntries(snapshot.people.map((p) => [p.login, p.login]))
      fake.admins.add('you')
      for (const [path, data] of Object.entries(snapshot.files))
        fake.putRaw(path, JSON.stringify(data))
      adapter = createGitHubAdapter({
        token: 'you',
        owner: fake.owner,
        repo: fake.repo,
        branch: 'main',
        treeTtlMs: 0,
        fetchFn: async (...args) => {
          requests++
          await wait(latency)
          return fake.fetch(...args)
        },
      })
    } else {
      db.raw.exec(importSql(snapshot))
      db.raw.exec("UPDATE control SET phase='live'")
      const space = new StudySpace(
        {
          waitUntil() {},
          getWebSockets() {
            return []
          },
        },
        { MODE: 'sandbox', DB: db, APP: snapshot.binding.app, SERVICE: snapshot.binding.service },
      )
      globalThis.fetch = async (url, init) => {
        ensure(url.startsWith(snapshot.binding.service + '/'), 'unexpected request')
        requests++
        await wait(latency)
        return space.fetch(new Request(url, init))
      }
      adapter = cloudAdapter({
        token: 'fixture-you',
        mode: 'github',
        repo: 'synthetic/study',
        branch: 'main',
      })
    }
    const start = performance.now()
    await Promise.all([adapter.init(), adapter.getCurrentUser()])
    const [history] = await Promise.all([
      adapter.listStudyHistory(),
      adapter.listStudyTimers(),
      adapter.listMembers(),
      adapter.getWorkspace(),
    ])
    ensure(history.entries.length === 4380, 'benchmark dataset')
    const cold = Math.round(performance.now() - start)
    const calls = requests
    adapter.invalidateEntrySnapshot()
    const warmStart = performance.now()
    await Promise.all([adapter.listStudyHistory(true), adapter.listStudyTimers()])
    samples.push({
      cold,
      calls,
      refresh: Math.round(performance.now() - warmStart),
      refreshCalls: requests - calls,
    })
    db.raw.close()
  }
  console.log({ provider, latency, samples })
}
