import type { Plugin } from 'vite'
import { startup } from './recoverPagesStartup.ts'

// Cached shells from these two public releases predate startup recovery.
const legacyEntries = ['index-Dhy46jJO.js', 'index-siJTK3ky.js']
const recoveryPage = 'app-recovery.html'
const legacyBridge = `
const recovery = new URL('../${recoveryPage}', import.meta.url)
recovery.searchParams.set('retry', Date.now().toString(36))
recovery.hash = encodeURIComponent(location.pathname + location.search + location.hash)
location.replace(recovery)
`

export async function pagesRecovery(csp: string): Promise<Plugin> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(startup))
  const hash = btoa(String.fromCharCode(...new Uint8Array(digest)))

  return {
    name: 'study-pages-recovery',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, { path }) {
        const shell = path === '/index.html' || path === '/'
        const policy = shell ? csp.replace("script-src 'self'", `script-src 'self' 'sha256-${hash}'`) : csp
        const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}" />`
        const setup = shell ? `${meta}\n    <script>${startup}</script>` : meta
        const withCsp = html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    ${setup}`)
        if (!shell) return withCsp
        return withCsp
          .replace('<script type="module" crossorigin src=', '<script data-entry-resource type="module" crossorigin src=')
          .replace('<link rel="stylesheet" crossorigin href=', '<link data-entry-resource rel="stylesheet" crossorigin href=')
      },
    },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const shell = bundle['index.html']
        if (shell?.type !== 'asset' || typeof shell.source !== 'string' ||
            !shell.source.includes('<script data-entry-resource ') || !shell.source.includes('<link data-entry-resource ')) {
          throw new Error('Could not install recovery on the generated study entry script and stylesheet.')
        }
        const recovery = shell.source.replace('<title>', '<meta name="robots" content="noindex, nofollow" />\n    <title>')
        this.emitFile({ type: 'asset', fileName: recoveryPage, source: recovery })
        for (const entry of legacyEntries) {
          this.emitFile({ type: 'asset', fileName: `assets/${entry}`, source: legacyBridge })
        }
      },
    },
  }
}
