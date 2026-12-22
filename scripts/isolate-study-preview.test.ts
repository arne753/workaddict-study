import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildCsp } from '../src/config/csp'

const script = resolve('scripts/isolate-study-preview.mjs')
const page = (helper: string | null = null) =>
  `<meta http-equiv="Content-Security-Policy" content="${buildCsp(helper)}" />\n<body><div id="root"></div></body>`

describe('isolating the synthetic release preview', () => {
  let temporary: string
  let preview: string
  beforeEach(() => {
    temporary = mkdtempSync(join(tmpdir(), 'study-preview-test-'))
    preview = join(temporary, 'dist-preview')
    mkdirSync(join(preview, 'nested'), { recursive: true })
  })
  afterEach(() => {
    for (const path of ['_headers', 'index.html', join('nested', 'index.html'), 'app-recovery.html']) {
      rmSync(join(preview, path), { force: true })
    }
    rmdirSync(join(preview, 'nested'))
    rmdirSync(preview)
    rmdirSync(temporary)
  })

  const isolate = () => execFileSync(process.execPath, [script], { cwd: temporary, stdio: 'pipe' })

  it('blocks connections on the app shell and nested pages and writes restrictive host headers', () => {
    writeFileSync(join(preview, 'index.html'), page())
    writeFileSync(join(preview, 'nested', 'index.html'), page())
    writeFileSync(join(preview, 'app-recovery.html'), page())
    isolate()
    const shell = readFileSync(join(preview, 'index.html'), 'utf8')
    const nested = readFileSync(join(preview, 'nested', 'index.html'), 'utf8')
    expect(shell).toContain('use the demo only')
    const recovery = readFileSync(join(preview, 'app-recovery.html'), 'utf8')
    expect(recovery).toContain('use the demo only')
    for (const html of [shell, nested, recovery]) {
      expect(html).toContain("connect-src 'none'")
      expect(html).not.toContain('https://api.github.com')
    }
    expect(readFileSync(join(preview, '_headers'), 'utf8')).toContain("frame-ancestors 'none'")
  })

  it('refuses a build with configured OAuth without altering any pages', () => {
    writeFileSync(join(preview, 'index.html'), page())
    writeFileSync(join(preview, 'nested', 'index.html'), page('https://example.workers.dev'))
    expect(isolate).toThrow(/expected the CSP of a build without GitHub App settings/)
    expect(readFileSync(join(preview, 'index.html'), 'utf8')).toBe(page())
  })
})
