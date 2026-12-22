import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  localStorage.clear()
  delete document.documentElement.dataset.themeFamily
  delete document.documentElement.dataset.theme
  vi.resetModules()
})

it('only enables theme families for the confirmed GitHub owner or isolated preview', async () => {
  const { canSelectThemeFamily } = await import('./themeFamilies')
  const owner = { owner: true, isPending: false, isError: false }
  expect(canSelectThemeFamily('github', owner, false)).toBe(true)
  expect(canSelectThemeFamily('github', { ...owner, owner: false }, false)).toBe(false)
  expect(canSelectThemeFamily('github', { ...owner, isPending: true }, false)).toBe(false)
  expect(canSelectThemeFamily('github', { ...owner, isError: true }, false)).toBe(false)
  expect(canSelectThemeFamily('demo', owner, false)).toBe(false)
  expect(canSelectThemeFamily('demo', { ...owner, owner: false }, true)).toBe(true)
  expect(canSelectThemeFamily('github', { ...owner, owner: false }, true)).toBe(false)
})

it('remembers the family locally and clears its appearance when leaving an eligible workspace', async () => {
  const first = await import('./themeFamilies')
  document.documentElement.dataset.theme = 'dark'
  first.selectThemeFamily('nocturne')
  expect(localStorage.getItem('workaddict.themeFamily')).toBeNull()

  first.setThemeFamilyAccess(true)
  first.selectThemeFamily('porcelain')
  expect(document.documentElement.dataset.themeFamily).toBe('porcelain')
  expect(document.documentElement.dataset.theme).toBe('dark')
  first.setThemeFamilyAccess(false)
  expect(document.documentElement.dataset.themeFamily).toBeUndefined()
  expect(localStorage.getItem('workaddict.themeFamily')).toBe('porcelain')

  vi.resetModules()
  const restored = await import('./themeFamilies')
  restored.applyThemeFamily()
  expect(document.documentElement.dataset.themeFamily).toBeUndefined()
  restored.setThemeFamilyAccess(true)
  expect(document.documentElement.dataset.themeFamily).toBe('porcelain')
})
