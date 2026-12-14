import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const database = process.argv[2]
if (database && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(database)) {
  throw new Error('Specify the dedicated messaging-test D1 database ID, or omit it for local development.')
}
const file = (name) => new URL(name, import.meta.url)
const quote = (value) => `'${value.replaceAll("'", "''")}'`
const synthetic = ['you', 'sam', 'kim', 'alex', 'riley', 'control-sam', 'control-riley']
const keys = Object.fromEntries(synthetic.map((account) => [account, `wdm_test_${randomBytes(32).toString('hex')}`]))
const roster = synthetic.map((account) => {
  const control = account.startsWith('control-')
  const login = control ? account.slice('control-'.length) : account
  const digest = createHash('sha256').update(keys[account]).digest('hex')
  return `INSERT INTO members (workspace, login, key_hash) VALUES (${quote(control ? 'synthetic-control' : 'synthetic-study')}, ${quote(login)}, ${quote(digest)});`
})
const now = Date.now()
const week = 7 * 86_400_000
const seed = [
  ['sam', 'you', 'I left the thermodynamics practice set in the study folder. Want to compare answers later?', now - 2_400_000, now - 2_400_000 + week],
  ['kim', 'you', 'Quick reminder: the mock exam starts at 10 tomorrow.', now - 1_200_000, now - 1_200_000 + week],
  ['kim', 'sam', 'This synthetic message has already expired.', now - week - 60_000, now - 60_000],
].map(([sender, recipient, text, sent, expiry]) =>
  `INSERT INTO messages (workspace, id, sender, recipient, body, sent_at, expires_at) VALUES ('synthetic-study', '${randomUUID()}', ${quote(sender)}, ${quote(recipient)}, ${quote(text)}, ${sent}, ${expiry});`)

await mkdir(file('.local/'), { recursive: true })
await writeFile(file('.local/keys.json'), `${JSON.stringify(keys, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
await writeFile(file('.local/seed.sql'), [...roster, ...seed].join('\n') + '\n', { flag: 'wx', mode: 0o600 })
const template = await readFile(file('wrangler.toml'), 'utf8')
const config = template.replace('workers_dev = false', `workers_dev = ${Boolean(database)}`) + `
[[d1_databases]]
binding = "DB"
database_name = "workaddict-study-messaging-test"
database_id = "${database ?? '00000000-0000-0000-0000-000000000000'}"
migrations_dir = "migrations"
`
await writeFile(file('wrangler.hosted.toml'), config, { flag: 'wx' })
console.log('Prepared isolated Worker config and synthetic seed. Test keys: messaging-test/.local/keys.json (do not share publicly).')
