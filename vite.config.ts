import { defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import pkg from './package.json' with { type: 'json' }
import { pagesRecovery } from './scripts/pagesRecovery.ts'
import { SEO_PAGE_FILES } from './src/app/seoPages.ts'
import { buildCsp } from './src/config/csp.ts'
import { APP_ENV_KEYS, githubAppConfig } from './src/config/githubApp.ts'
import { timerOrigin } from './src/config/timer.ts'
import { configuredMessagingOrigin } from './src/config/messaging.ts'

// The config runs in Node; the app's tsconfig has no Node types, so declare the one global used.
declare const process: { env: Record<string, string | undefined> }

function studyCsp(mode: string, isBuild: boolean): string {
  const env = loadEnv(mode, '.', 'VITE_')
  const app = githubAppConfig(env)
  const messaging = configuredMessagingOrigin(mode, env.VITE_MESSAGING_ORIGIN)
  if (env.VITE_MESSAGING_ORIGIN && (!messaging || !app.loginHelperUrl.startsWith('https://'))) {
    throw new Error('Messaging requires the exact release or acceptance Worker origin and the GitHub App settings.')
  }
  if (mode === 'study-messaging-test' && APP_ENV_KEYS.some((key) => env[key]?.trim())) {
    throw new Error('The isolated messaging backend preview must not contain GitHub App settings.')
  }
  if (isBuild && APP_ENV_KEYS.some((key) => env[key]?.trim()) && !app.loginHelperUrl.startsWith('https://')) {
    throw new Error('Configure all three public GitHub App variables with an HTTPS Worker origin (no path), or leave all three empty.')
  }
  const timer = timerOrigin(mode, env.VITE_TIMER_ORIGIN)
  if (env.VITE_TIMER_ORIGIN && (!timer || !app.loginHelperUrl.startsWith('https://'))) throw new Error('Invalid timer configuration')
  const csp = buildCsp(app.loginHelperUrl || null, messaging, timer)
  if (mode === 'study-d1' || mode === 'study-d1-exams') {
    if (Object.values(env).some(Boolean)) throw new Error('D1 sandbox must be built without VITE variables')
    const worker = mode === 'study-d1-exams' ? 'workaddict-study-exams' : 'workaddict-study-d1-lab'
    return csp.replace(/connect-src [^;]+/, `connect-src 'self' wss://${worker}.arne753.workers.dev`)
      .replace(' https://avatars.githubusercontent.com', '')
  }
  if (env.VITE_STUDY_D1) {
    if (!/^[a-f0-9]{64}$/.test(env.VITE_STUDY_D1) || mode !== 'production' || !app.loginHelperUrl || timer || messaging)
      throw new Error('D1 requires GitHub sign-in with legacy service endpoints disabled')
    return csp.replace('connect-src ', 'connect-src https://workaddict-study-data.arne753.workers.dev wss://workaddict-study-data.arne753.workers.dev ')
  }
  return csp
}

export default defineConfig(({ mode, command }) => ({
  plugins: [
    react(),
    pagesRecovery(studyCsp(mode, command === 'build')),
  ],
  // Relative base: works on any GitHub Pages path (hash routing, so no deep-link rewrites needed).
  base: './',
  // Only the version string reaches the bundle, not the whole manifest. Deploys pass the next
  // release version (scripts/next-version.mjs); local builds fall back to package.json.
  define: {
    __APP_VERSION__: JSON.stringify(process.env.APP_VERSION || pkg.version),
  },
  build: {
    chunkSizeWarningLimit: 1500,
    // The app plus the static search pages; each HTML entry gets the CSP from cspPlugin.
    rollupOptions: {
      input: ['index.html', ...SEO_PAGE_FILES],
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    // Pin the process zone so no test passes only because of the machine's zone; zone-aware
    // code is tested with explicit zones such as Europe/Vienna.
    env: { TZ: 'UTC' },
    css: false,
  },
}))
