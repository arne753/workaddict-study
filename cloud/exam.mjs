// Virtual 12-hour exam day. Local SQLite + the same StudySpace command handler.
// No sockets or requests to any real service. Logical SQLite changes exclude
// index billing. The budget script separately estimates provider quota.
import { database, importSql, synthetic, verify, extract, bundle, hash, ensure } from './tools.mjs'
import { randomUUID, randomBytes } from 'node:crypto'
const { StudySpace } = await bundle('cloud/src/index.ts')
const realClock = Date.now
const midnight = Date.UTC(2026, 11, 28)
const opening = midnight + 8 * 3600000
let clock = opening
Date.now = () => clock
try {
  for (const rounds of [10, 15, 20])
    for (const n of [10, 15, 30, 50]) {
      clock = opening
      const devices = 2 * n
      const fixture = synthetic(n, 365, 2, midnight - 1)
      for (const path in fixture.files) if (path.startsWith('timers/')) delete fixture.files[path]
      const db = database()
      db.raw.exec(importSql(fixture))
      db.raw.exec("UPDATE control SET phase='live', revision=2")
      const base = fixture.binding.service
      const sockets = []
      let frames = 0,
        bytes = 0,
        requests = 0,
        renewals = 0,
        streamError = false
      const space = new StudySpace(
        {
          waitUntil() {},
          getWebSockets() {
            return sockets
          },
        },
        { MODE: 'sandbox', DB: db, APP: base, SERVICE: base },
      )
      const changes = () => db.prepare('SELECT total_changes() n').first().n
      const before = changes()
      function device(account) {
        let lease
        let token
        let revision = 2
        const socket = {
          deserializeAttachment: () => lease,
          send(packet) {
            const message = JSON.parse(packet)
            if (message.revision !== ++revision) streamError = true
            frames++
            bytes += Buffer.byteLength(packet)
          },
          close() {
            streamError = true
          },
        }
        sockets.push(socket)
        return {
          renew() {
            token = randomBytes(32).toString('hex')
            lease = { digest: hash(token), account, push: true, expires: clock + 1800000 }
            db.prepare('INSERT INTO leases VALUES(?,?,?)')
              .bind(lease.digest, account, lease.expires)
              .run()
            renewals++
          },
          async call(cmd, operation = randomUUID()) {
            requests++
            const response = await space.fetch(
              new Request(base + '/api/command', {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
                body: JSON.stringify({ version: 1, cmd, operation }),
              }),
            )
            const result = await response.json()
            ensure(response.status === 200, cmd[0] + ' ' + response.status + ' ' + result.error)
            return result.result
          },
        }
      }
      const pairs = fixture.people.map(({ account }) => [device(account), device(account)])
      let renewal = opening
      function advance(time) {
        while (renewal <= time) {
          clock = renewal
          for (const device of pairs.flat()) device.renew()
          renewal += 29 * 60000
        }
        clock = time
      }
      const expected = new Map()
      for (let turn = 0; turn < rounds; turn++) {
        const at = opening + turn * (720 / rounds) * 60000
        advance(at)
        const start = new Date(clock).toISOString()
        const starts = await Promise.all(
          pairs.map((pair) =>
            pair[0].call([
              'startTimer',
              { description: 'Lecture', projectId: 'subject-6', tagIds: [] },
              start,
            ]),
          ),
        )
        advance(at + 8 * 60000)
        await Promise.all(
          pairs.map((pair, i) =>
            pair[1].call(['updateTimer', { description: 'Lecture notes' }, starts[i].timer.id]),
          ),
        )
        advance(at + 30 * 60000)
        const end = new Date(clock).toISOString()
        const stops = pairs.flatMap((pair, i) => {
          const operation = randomUUID()
          const timerId = starts[i].timer.id
          expected.set(timerId, { start, end, login: fixture.people[i].login })
          const args = [
            'stopTimer',
            end,
            { timerId, login: fixture.people[i].login },
            null,
            { originalStart: start },
          ]
          return pair.map((d) => d.call(args, operation))
        })
        for (const result of await Promise.all(stops)) ensure(result.end === end, 'wrong end')
        if (turn + 1 === rounds) {
          advance(opening + 12 * 3600000)
          ensure(renewals === 25 * devices, 'lease count')
          const saved = db
            .prepare('SELECT id,login,start,finish FROM sessions WHERE start>=?')
            .bind(new Date(opening).toISOString())
            .all().results
          ensure(saved.length === n * (turn + 1), 'lost session')
          for (const row of saved) {
            const e = expected.get(row.id)
            ensure(
              e && row.start === e.start && row.finish === e.end && row.login === e.login,
              'changed study time',
            )
          }
          ensure(!db.prepare('SELECT count(*) n FROM timers').first().n, 'timer remained')
          ensure(
            !streamError && frames === saved.length * 3 * devices,
            'missing or reordered frame',
          )
          console.log(
            JSON.stringify({
              n,
              devices,
              hours: 12,
              rounds,
              sessions: saved.length,
              duplicateStops: saved.length,
              requests,
              frames,
              bytes,
              renewals,
              logicalChanges: changes() - before,
            }),
          )
        }
      }
      const restored = await extract(db)
      await verify(db, restored)
      ensure(
        JSON.stringify(restored.files['wrapped/awards.json']) ===
          JSON.stringify(fixture.files['wrapped/awards.json']),
        'award ledger changed',
      )
      db.raw.close()
    }
} finally {
  Date.now = realClock
}
