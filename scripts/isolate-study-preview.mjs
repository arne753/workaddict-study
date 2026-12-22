import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const backend = process.argv[2] === '--messaging-backend'
const root = resolve(backend ? 'dist-messaging-test' : 'dist-preview')
const connect = backend ? "'self'" : "'none'"
const entry = join(root, 'index.html')
const recovery = join(root, 'app-recovery.html')
const policy = /(<meta http-equiv="Content-Security-Policy" content="[^"]*?; )connect-src ([^;]+)(;[^"]*"\s*\/?>)/
const expected = 'https://api.github.com https://*.clockify.me'

async function listHtml(directory) {
  const found = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) found.push(...await listHtml(path))
    else if (entry.isFile() && entry.name.endsWith('.html')) found.push(path)
  }
  return found
}

const files = await listHtml(root)
if (!files.includes(entry)) throw new Error('Build into dist-preview before isolating the preview.')
const changes = []
for (const path of files) {
  const html = await readFile(path, 'utf8')
  if (html.match(policy)?.[2] !== expected) {
    throw new Error('Refusing to publish: expected the CSP of a build without GitHub App settings.')
  }
  const isolated = html.replace(policy, `$1connect-src ${connect}$3`)
  changes.push([path, path === entry || path === recovery ? isolated.replace(/<body>/i,
    backend
      ? '<body><p class="banner banner-warning" role="status">Isolated messaging test — use the demo only. Do not enter GitHub credentials or real data.</p>'
      : '<body><p class="banner banner-warning" role="status">Synthetic preview — use the demo only. Never enter a credential here.</p>') : isolated])
}
for (const [path, content] of changes) await writeFile(path, content)
await writeFile(join(root, '_headers'), `/*
  Content-Security-Policy: connect-src ${connect}; frame-ancestors 'none'
  Referrer-Policy: no-referrer
  X-Robots-Tag: noindex, nofollow
`)
console.log(`Isolated ${changes.length} preview pages. ${backend ? 'Only same-origin connections are allowed.' : 'API calls are blocked by CSP.'}`)
