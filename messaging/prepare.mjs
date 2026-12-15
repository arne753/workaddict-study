import { readFile, writeFile } from 'node:fs/promises'

const [mode, database, repo, repoId, branch] = process.argv.slice(2)
if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(database ?? '') ||
    (mode !== 'sandbox' && mode !== 'production')) {
  throw new Error('Specify sandbox or production followed by its dedicated D1 database ID.')
}
const sandbox = mode === 'sandbox'
if (sandbox && repo) throw new Error('Sandbox configuration is restricted to the named private synthetic repository.')
if (!sandbox && (!/^[a-z\d][a-z\d-]{0,38}\/[a-z\d._-]{1,100}$/.test(repo ?? '') ||
    !/^[1-9]\d{0,14}$/.test(repoId ?? '') || !/^[a-zA-Z0-9][a-zA-Z0-9_./-]{0,127}$/.test(branch ?? ''))) {
  throw new Error('Production configuration requires an explicitly approved repository, immutable GitHub repository ID and branch.')
}
const workspace = sandbox ? { repo: 'arne753/workaddict-study-sandbox', id: 1483787384, branch: 'main' }
  : { repo, id: Number(repoId), branch }
const name = `workaddict-study-messaging${sandbox ? '-sandbox' : ''}`
const template = await readFile(new URL('./wrangler.toml', import.meta.url), 'utf8')
const config = template.replace('name = "workaddict-study-messaging"', `name = "${name}"`)
  .replace('https://workaddict-study-messaging.arne753.workers.dev', `https://${name}.arne753.workers.dev`)
  .replace('workers_dev = false', 'workers_dev = true')
  .replace("WORKSPACES = '[]'", `WORKSPACES = '${JSON.stringify([workspace])}'`)
  .replace('MESSAGING_ENABLED = "false"', `MESSAGING_ENABLED = "${sandbox}"`)
  .replace('17172040', sandbox ? '17172042' : '17172040')
  .replace('17172041', sandbox ? '17172043' : '17172041')
const file = `wrangler.${mode}.local.toml`
await writeFile(new URL(`./${file}`, import.meta.url), `${config}
[[d1_databases]]
binding = "DB"
database_name = "${name}"
database_id = "${database}"
migrations_dir = "migrations"
`, { flag: 'wx' })
console.log(`Created messaging/${file} for ${name}.`)
