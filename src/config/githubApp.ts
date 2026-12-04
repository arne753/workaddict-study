export interface GitHubAppConfig {
  clientId: string
  slug: string
  loginHelperUrl: string
}

const OFF = { clientId: '', slug: '', loginHelperUrl: '' }
export const APP_ENV_KEYS = [
  'VITE_GITHUB_APP_CLIENT_ID',
  'VITE_GITHUB_APP_SLUG',
  'VITE_LOGIN_HELPER_URL',
] as const

export function githubAppConfig(env: Record<string, string | undefined>): GitHubAppConfig {
  const [clientId = '', slug = '', helper = ''] = APP_ENV_KEYS.map((key) => env[key]?.trim())
  if (!/^[a-z0-9_-]+$/i.test(clientId) || !/^[a-z0-9][a-z0-9-]*$/.test(slug) || !helper) {
    return { ...OFF }
  }
  try {
    const url = new URL(helper)
    const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)
    if (
      (!local && url.protocol !== 'https:') ||
      !/^[a-z0-9.-]+$/.test(url.hostname) ||
      url.pathname !== '/' || url.search || url.hash || url.username || url.password
    ) return { ...OFF }
    return { clientId, slug, loginHelperUrl: url.origin }
  } catch {
    return { ...OFF }
  }
}
