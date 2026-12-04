import { buildCsp } from './csp'
import { githubAppConfig } from './githubApp'

const config = {
  VITE_GITHUB_APP_CLIENT_ID: 'Iv23-test',
  VITE_GITHUB_APP_SLUG: 'workaddict-study-test',
  VITE_LOGIN_HELPER_URL: 'https://study-login.example.test/',
}

const BEFORE =
  "default-src 'self'; script-src 'self'; style-src 'self'; " +
  "img-src 'self' data: blob: https://avatars.githubusercontent.com; font-src 'self' data:; " +
  'connect-src https://api.github.com https://*.clockify.me; ' +
  "object-src 'none'; base-uri 'self'; form-action 'none'; " +
  "require-trusted-types-for 'script'; trusted-types 'none'"

describe('Content Security Policy', () => {
  it('adds only the login helper origin to connect-src', () => {
    const csp = buildCsp(githubAppConfig(config).loginHelperUrl)
    expect(csp).toBe(
      BEFORE.replace(
        'connect-src https://api.github.com',
        'connect-src https://api.github.com https://study-login.example.test',
      ),
    )
  })

  it('allows a loopback helper in development', () => {
    const app = githubAppConfig({ ...config, VITE_LOGIN_HELPER_URL: 'http://localhost:8787/' })
    expect(app.loginHelperUrl).toBe('http://localhost:8787')
  })

  it('does not use any OAuth service without explicit, complete configuration', () => {
    for (const env of [{}, { ...config, VITE_GITHUB_APP_SLUG: '' }, { ...config, VITE_LOGIN_HELPER_URL: '' }]) {
      const app = githubAppConfig(env)
      expect(app.clientId).toBe('')
      expect(buildCsp(app.loginHelperUrl)).toBe(BEFORE)
    }
  })

  it.each(['https://study-login.example.test/token', 'https://study-login.example.test/?a=b', 'http://study-login.example.test', 'https://user:pass@study-login.example.test', 'data:text/plain,worker'])('rejects invalid helper URL %s', (url) => {
    expect(githubAppConfig({ ...config, VITE_LOGIN_HELPER_URL: url }).clientId).toBe('')
  })
})
