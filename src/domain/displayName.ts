export function normalizeDisplayName(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 200 || /[\p{C}\p{Zl}\p{Zp}]/u.test(value)) return
  const name = value.normalize('NFKC').trim().replace(/\p{Zs}+/gu, ' ')
  if ([...name].length <= 40 && /^[\p{L}\p{N}\p{M} .’'_-]+$/u.test(name) && /[\p{L}\p{N}]/u.test(name)) return name
}

export function displayNameKey(name: string): string {
  return name.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

export function memberName(member: { login: string; displayName?: string }): string {
  return member.displayName ?? member.login
}
