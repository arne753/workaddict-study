import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  localStorage.clear()
  delete document.documentElement.dataset.themeFamily
  delete document.documentElement.dataset.theme
  vi.resetModules()
})

it('applies a previously saved family at startup without changing the saved appearance mode', async () => {
  localStorage.setItem('workaddict.themeFamily', 'amethyst')
  localStorage.setItem('workaddict.theme', 'dark')
  const { applyTheme } = await import('./theme')
  const { applyThemeFamily } = await import('./themeFamilies')

  applyTheme()
  applyThemeFamily()

  expect(document.documentElement.dataset.themeFamily).toBe('amethyst')
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(localStorage.getItem('workaddict.themeFamily')).toBe('amethyst')
  expect(localStorage.getItem('workaddict.theme')).toBe('dark')
})

it('persists a selected family and restores the default Graphite appearance when reset', async () => {
  const { applyThemeFamily, selectThemeFamily } = await import('./themeFamilies')
  applyThemeFamily()
  expect(document.documentElement.dataset.themeFamily).toBeUndefined()
  selectThemeFamily('porcelain')
  expect(document.documentElement.dataset.themeFamily).toBe('porcelain')
  expect(localStorage.getItem('workaddict.themeFamily')).toBe('porcelain')

  vi.resetModules()
  const restored = await import('./themeFamilies')
  restored.applyThemeFamily()
  expect(document.documentElement.dataset.themeFamily).toBe('porcelain')

  restored.selectThemeFamily('graphite')
  expect(document.documentElement.dataset.themeFamily).toBeUndefined()
  expect(localStorage.getItem('workaddict.themeFamily')).toBeNull()
})
