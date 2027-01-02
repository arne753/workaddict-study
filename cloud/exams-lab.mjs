// Build an isolated, credential-free exam lab. Never take a workspace or binding
// from the command line. Supply only the newly created exam D1 ID locally.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { bundle, database, ensure, importSql, synthetic, verify } from './tools.mjs'

const name = 'workaddict-study-exams'
const service = `https://${name}.arne753.workers.dev`
const dir = 'cloud/.local/'
mkdirSync(dir, { recursive: true })
const id = readFileSync(dir + 'exams-id', 'utf8').trim()
ensure(/^[a-f0-9-]{36}$/.test(id), 'exam database ID')
const config = readFileSync('cloud/wrangler.toml', 'utf8')
  .replaceAll('workaddict-study-d1-lab', name)
  .replaceAll('1717205', '1717216')
  // The disposable lab doesn't need a scheduled maintenance trigger.
  .split('[triggers]')[0]
  .replace('REPLACE_WITH_ISOLATED_ID', id)
writeFileSync('cloud/wrangler.exams.local.toml', config)

const snapshot = synthetic(8, 35)
Object.assign(snapshot.binding, { app: service, service })
const { dateKey, addDays } = await bundle('src/domain/zoned.ts')
const zone = snapshot.files['workspace.json'].timeZone
const now = Date.now()
const day = (offset) => dateKey(addDays(now, offset, zone), zone)
const db = database()
const sql = importSql(snapshot)
db.raw.exec(sql)
await verify(db, snapshot, true)
const fixture = [
  ['you', 7, -12],
  ['you', 1, 12],
  ['kim', 0, 5],
  ['kim', 2, 5],
  ['kim', 6, 14],
  // Keep the Today example available for the review week.
  ...Array.from({ length: 7 }, (_, i) => ['sam', 3 + (i % 3), i]),
]
const seed = fixture.map(
  ([account, project, offset], i) =>
    `INSERT INTO exams(account,id,project,day) VALUES('${account}','fixture-${i}','subject-${project}','${day(offset)}');`,
)
seed.push(
  `UPDATE control SET phase='live' WHERE synthetic=1 AND service='${service}' AND app=service AND phase='locked';`,
)
db.raw.exec(seed.join('\n'))
ensure(db.prepare('SELECT phase FROM control').first().phase === 'live', 'lab binding')
writeFileSync(dir + 'exams.sql', [sql, ...seed].join('\n'))
console.log('Verified synthetic exam sandbox for', day(0))
