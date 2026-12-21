import { spawnSync } from 'node:child_process'

const suites = ['mobile', 'statistics', 'messaging', 'wrapped', 'suggestions']
const isolated = ['messaging', 'suggestions']
const engines = ['webkit', 'chromium']
const args = process.argv.slice(2)
const selected = args.filter((arg) => !arg.startsWith('--'))
const options = args.filter((arg) => arg.startsWith('--'))
const browser = options.find((arg) => arg.startsWith('--browser='))?.split('=')[1]
if (selected.some((name) => !suites.includes(name)) ||
    options.some((arg) => arg !== '--built' && !engines.some((engine) => arg === `--browser=${engine}`))) {
  throw new Error('Usage: npm run test:regression -- [mobile statistics messaging wrapped suggestions] [--built] [--browser=webkit|chromium]')
}
const active = selected.length ? [...new Set(selected)] : suites
const browsers = browser ? [browser] : engines
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('STUDY_'))),
  VITE_GITHUB_APP_CLIENT_ID: '', VITE_GITHUB_APP_SLUG: '', VITE_LOGIN_HELPER_URL: '', VITE_MESSAGING_ORIGIN: '',
}
const failures = []
const run = (label, command, overrides = {}) => {
  console.log(`\n${label}`)
  const result = spawnSync(process.execPath, command, { stdio: 'inherit', env: { ...env, ...overrides } })
  if (result.status === 0) return true
  failures.push(new Error(`${label}: ${result.error?.message ?? result.signal ?? `exit ${result.status}`}`))
  return false
}

const built = options.includes('--built')
const npm = process.env.npm_execpath
if (!built && !npm) throw new Error('Run via npm or supply --built with prebuilt synthetic assets.')
const appReady = built || active.every((name) => isolated.includes(name)) || run('Build app', [npm, 'run', 'build'])
const previewReady = !active.some((name) => isolated.includes(name)) || built || (
  run('Build synthetic preview', [npm, 'run', 'build', '--', '--mode', 'study-preview', '--outDir', 'dist-preview']) &&
  run('Isolate synthetic preview', ['scripts/isolate-study-preview.mjs'])
)
const flags = { mobile: 'STUDY_MOBILE_MATRIX', statistics: 'STUDY_BENCH_STATISTICS', wrapped: 'STUDY_BENCH_WRAPPED_RELEASE' }
for (const name of active) for (const engine of browsers) {
  if (name === 'messaging') {
    if (previewReady) run(`${engine} messaging`, ['scripts/verify-study-messaging.mjs', '--local', '--split-coverage'], { STUDY_BROWSER: engine })
  } else if (name === 'suggestions') {
    if (previewReady) run(`${engine} suggestions`, ['scripts/verify-study-suggestions.mjs', '--local'], { STUDY_BROWSER: engine })
  } else if (appReady) {
    run(`${engine} ${name}`, ['scripts/benchmark-study.mjs'], { STUDY_BROWSER: engine, [flags[name]]: '1' })
  }
}
if (failures.length) throw new AggregateError(failures, 'Focused browser checks failed')
