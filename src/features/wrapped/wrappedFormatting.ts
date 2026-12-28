import { nlBE } from 'date-fns/locale'
import { formatClock, formatHM } from '../../domain/time'
import type { WrappedAward } from '../../domain/weeklyWrapped'
import { format } from '../../domain/zoned'
import { wrappedCopy } from './wrappedCopy'

const percentage = new Intl.NumberFormat('nl-BE', { style: 'percent', maximumFractionDigits: 1 })
const wholeNumber = new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 0 })
const points = new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 2 })
export const wrappedPercent = (fraction: number) => percentage.format(fraction)

export function formattedChange(ms: number, previous: number | null) {
  if (previous === null) return wrappedCopy.noBaseline
  if (!previous) return ms > 0 ? `+${formatHM(ms)} · ${wrappedCopy.newActivity}` : wrappedCopy.noActivity
  const delta = ms - previous
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : ''
  const fraction = wrappedPercent(Math.abs(delta / previous))
  return `${sign}${formatHM(Math.abs(delta))} · ${sign}${fraction}`
}

const awardTime = (ms: number) => ms % 60_000 === 0 ? formatHM(ms) : formatClock(ms)
export function formattedAward({ id, winner }: WrappedAward, zone: string, projectName: (id: string) => string | undefined) {
  switch (id) {
    case 'nineToFive': return { score: points.format(winner.score) + ' / 100' }
    case 'babbelaar': return { score: wholeNumber.format(winner.score) }
    case 'doorzetter': return { score: winner.score < 0.005 ? '< 0,01' : points.format(winner.score) }
    case 'specialist': return { score: wrappedPercent(winner.score), detail: wrappedCopy.awardTimeShare(
      awardTime(winner.actual!), awardTime(winner.total!), projectName(winner.projectId!) ?? wrappedCopy.historicalProject(winner.projectId!)) }
    case 'podiumKing': return { score: wrappedCopy.awardDays(winner.score) }
    case 'runnerUp': return { score: `#${winner.score}`, detail: awardTime(winner.actual!) }
    case 'focusser': return { score: awardTime(winner.score), detail: wrappedCopy.awardSessions(winner.count!) }
    case 'comeback':
    case 'recordBreaker': return { score: `+${awardTime(winner.score)}`, detail: `${awardTime(winner.previous!)} → ${awardTime(winner.actual!)}` }
    case 'peakDay': return { score: awardTime(winner.score), detail: format(winner.dayStart!, 'EEEE d MMMM', { locale: nlBE }, zone) }
    default: return { score: awardTime(winner.score) }
  }
}
