import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const mode = process.argv[2]
assert.ok(mode === 'sandbox' || mode === 'production', 'Specify sandbox or production')
const name = `workaddict-study-messaging${mode === 'sandbox' ? '-sandbox' : ''}`
const source = await readFile(new URL(`./wrangler.${mode}.local.toml`, import.meta.url), 'utf8')
const value = (key) => source.match(new RegExp(`^${key} = "([^"\\r\\n]+)"\\r?$`, 'm'))?.[1]
const origin = `https://${name}.arne753.workers.dev`
assert.equal(value('name'), name)
assert.equal(value('database_name'), name)
assert.equal(value('SERVICE_ORIGIN'), origin)
assert.equal(value('APP_ORIGIN'), 'https://arne753.github.io')
assert.ok(!/^SESSION_SIGNING_KEY\s*=/m.test(source), 'Use a Worker secret binding, not a local configuration value')
let raw = ''
for await (const chunk of process.stdin) raw += chunk.toString()
const databases = JSON.parse(raw)
const matches = databases.filter((database) => database.name === name)
assert.equal(matches.length, 1, 'Exactly one named D1 binding must be present in the authenticated Cloudflare account')
assert.ok(matches[0].uuid && value('database_id') === matches[0].uuid, 'Configured D1 ID does not match the actual named database')
console.log(`Verified ${mode} deployment target and its separate D1 binding.`)
