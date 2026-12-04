// Project and author links, shared by the start page footer and Settings → About.
export const UPSTREAM_URL = 'https://github.com/Workaddict/workaddict'
export const REPO_URL = 'https://github.com/arne753/workaddict-study'
export const REPO_NAME = 'arne753/workaddict-study'
export const ISSUES_URL = `${REPO_URL}/issues`
export const SECURITY_URL = `${REPO_URL}/blob/main/SECURITY.md`
export const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`
export const LICENSE_NAME = 'AGPL-3.0'
export const AUTHOR_NAME = 'Benedikt Lehner'
export const AUTHOR_URL = 'https://github.com/BenediktLehner'
export const APP_VERSION = __APP_VERSION__

export function helpQuestionUrl(topic: string): string {
  const query = new URLSearchParams({
    title: `Help: ${topic}`,
    body: 'Describe the issue using synthetic examples only. Do not include credentials, private repository links, or study records.',
  })
  return `${ISSUES_URL}/new?${query}`
}
