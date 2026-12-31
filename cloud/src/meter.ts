import type { Statement } from '../../messaging-core'
import type { DB } from './records'

// Sandbox only. Count D1's returned billing metadata, including indexes and
// scans. Never log query arguments, bodies, response contents, or identities.
export function metered(db: DB) {
  const count = { read: 0, written: 0 }
  function record<T>(result: T): T {
    const meta = (result as { meta?: { rows_read: number; rows_written: number } }).meta
    if (meta) {
      count.read += meta.rows_read
      count.written += meta.rows_written
    }
    return result
  }
  const sources = new WeakMap<Statement, Statement>()
  function wrap(source: Statement): Statement {
    const wrapped: Statement = {
      bind: (...params) => wrap(source.bind(...params)),
      async all<Row>() {
        return record(await source.all<Row>())
      },
      async first<Row>() {
        return record(await source.all<Row>()).results[0] ?? null
      },
      async run() {
        return record(await source.run())
      },
    }
    sources.set(wrapped, source)
    return wrapped
  }
  const measured: DB = {
    prepare: (sql) => wrap(db.prepare(sql)),
    async batch(items) {
      return (await db.batch(items.map((item) => sources.get(item)!))).map(record)
    },
  }
  return { measured, count }
}
