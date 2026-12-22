import { useSyncExternalStore } from 'react'

export const themeFamilies = [
  { id: 'graphite', name: 'Graphite' },
  { id: 'nocturne', name: 'Nocturne' },
  { id: 'porcelain', name: 'Porcelain' },
  { id: 'amethyst', name: 'Amethyst' },
] as const

export type ThemeFamily = (typeof themeFamilies)[number]['id']

const KEY = 'workaddict.themeFamily'
const listeners = new Set<() => void>()

function readFamily(): ThemeFamily {
  try {
    const saved = localStorage.getItem(KEY)
    return themeFamilies.find(({ id }) => id === saved)?.id ?? 'graphite'
  } catch {
    return 'graphite'
  }
}

let selected = readFamily()

export function applyThemeFamily() {
  const root = document.documentElement
  if (selected !== 'graphite') root.dataset.themeFamily = selected
  else delete root.dataset.themeFamily
}

export function selectThemeFamily(family: ThemeFamily) {
  if (family === selected) return
  selected = family
  try {
    if (family === 'graphite') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, family)
  } catch {
    // The selection remains active in this tab when storage is unavailable.
  }
  applyThemeFamily()
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useThemeFamily() {
  return useSyncExternalStore(subscribe, () => selected)
}
