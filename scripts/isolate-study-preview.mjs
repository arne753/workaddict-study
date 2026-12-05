import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const root = resolve('dist-preview')
const shell = join(root, 'index.html')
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
if (!files.includes(shell)) throw new Error('Build into dist-preview before isolating the preview.')
const changes = []
for (const path of files) {
  const html = await readFile(path, 'utf8')
  if (html.match(policy)?.[2] !== expected) {
    throw new Error('Refusing to publish: expected the CSP of a build without GitHub App settings.')
  }
  const isolated = html.replace(policy, "$1connect-src 'none'$3")
  changes.push([path, path === shell ? isolated.replace(/<body>/i,
    '<body><p class="banner banner-warning" role="status">Synthetic preview — use the demo only. Never enter a credential here.</p>') : isolated])
}
for (const [path, content] of changes) await writeFile(path, content)
await writeFile(join(root, '_headers'), `/*
  Content-Security-Policy: connect-src 'none'; frame-ancestors 'none'
  Referrer-Policy: no-referrer
  X-Robots-Tag: noindex, nofollow
`)
console.log(`Isolated ${changes.length} preview pages. API calls are blocked by CSP.`)
