export const MESSAGING_APP_ORIGIN = 'https://arne753.github.io'

export function configuredMessagingOrigin(mode: string, value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (mode === 'production' && value === 'https://workaddict-study-messaging.arne753.workers.dev') return value
  if (mode === 'study-messaging-acceptance' && value === 'https://workaddict-study-messaging-sandbox.arne753.workers.dev') return value
  return null
}
