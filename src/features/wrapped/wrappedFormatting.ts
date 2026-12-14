import { formatHM } from '../../domain/time'
import { wrappedCopy } from './wrappedCopy'

const percentage = new Intl.NumberFormat('nl-BE', { style: 'percent', maximumFractionDigits: 1 })
export const wrappedPercent = (fraction: number) => percentage.format(fraction)

export function formattedChange(ms: number, previous: number | null) {
  if (previous === null) return wrappedCopy.noBaseline
  if (!previous) return ms > 0 ? `+${formatHM(ms)} · ${wrappedCopy.newActivity}` : wrappedCopy.noActivity
  const delta = ms - previous
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : ''
  const fraction = wrappedPercent(Math.abs(delta / previous))
  return `${sign}${formatHM(Math.abs(delta))} · ${sign}${fraction}`
}
