import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { database, importSql, synthetic, verify, ensure } from './tools.mjs'

const dir = 'cloud/.local/'
mkdirSync(dir, { recursive: true })
const db = database()
if (process.argv[2] === 'verify') {
  db.raw.exec(readFileSync(dir + 'remote.sql', 'utf8'))
  console.log(await verify(db, JSON.parse(readFileSync(dir + 'fixture.json', 'utf8'))))
} else {
  const snapshot = synthetic()
  const sql = importSql(snapshot)
  db.raw.exec(sql)
  db.raw.exec(sql)
  console.log(await verify(db, snapshot))
  const id = readFileSync('cloud-sandbox-id.local', 'utf8').trim()
  ensure(/^[a-f0-9-]{36}$/.test(id), 'sandbox ID')
  writeFileSync(
    'cloud/wrangler.lab.local.toml',
    readFileSync('cloud/wrangler.toml', 'utf8').replace('REPLACE_WITH_ISOLATED_ID', id),
  )
  writeFileSync(dir + 'fixture.json', JSON.stringify(snapshot))
  writeFileSync(dir + 'seed.sql', sql)
}
