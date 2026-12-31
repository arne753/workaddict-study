import type { TimeEntry } from '../../src/domain/types'

// A disposable, workspace-local read cache. D1 alone decides which month
// versions exist and what a signed-in user may see. Never use a stale hit.
export type LocalSql = {
  exec(query: string, ...params: (string | ArrayBuffer)[]): Iterable<Record<string, unknown>>
}
const maxBytes = 480000
async function pack(text: string) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Response(stream).arrayBuffer()
}
async function unpack(data: ArrayBuffer) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))
  return JSON.parse(await new Response(stream).text()) as TimeEntry[]
}
export class ColdMonths {
  private ready = false
  constructor(private sql: LocalSql) {}
  eligible(path: string, version: string) {
    const month = path.slice(-12, -5)
    return (
      /^[0-9a-f]{40}$/.test(version) &&
      month < new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 7)
    )
  }
  async read(keys: Map<string, string>) {
    const found = new Map<string, TimeEntry[]>()
    const paths = [...keys].filter(([p, v]) => this.eligible(p, v)).map(([p]) => p)
    if (!paths.length) return found
    try {
      if (!this.ready) {
        this.sql.exec(
          'CREATE TABLE IF NOT EXISTS cold(path TEXT PRIMARY KEY, version TEXT NOT NULL, data BLOB NOT NULL)',
        )
        this.ready = true
      }
      const hits = this.sql.exec(
        'SELECT path,version,data FROM cold WHERE path IN (SELECT value FROM json_each(?))',
        JSON.stringify(paths),
      )
      const reads = []
      for (const row of hits) {
        const path = String(row.path)
        if (row.version === keys.get(path))
          reads.push(unpack(row.data as ArrayBuffer).then((entries) => found.set(path, entries)))
      }
      await Promise.all(reads)
    } catch {
      /* quota, corrupted or unavailable cache: read D1 */
    }
    return found
  }
  async save(path: string, version: string, entries: TimeEntry[]) {
    if (!this.eligible(path, version)) return
    const text = JSON.stringify(entries)
    if (text.length > maxBytes) return
    try {
      const data = await pack(text)
      this.sql.exec('INSERT OR REPLACE INTO cold VALUES(?,?,?)', path, version, data)
    } catch {
      /* A miss needs no recovery or retry job. */
    }
  }
  forget(path: string) {
    if (this.ready)
      try {
        this.sql.exec('DELETE FROM cold WHERE path=?', path)
      } catch {
        /* version check also prevents reuse */
      }
  }
}
