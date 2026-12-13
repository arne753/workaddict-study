import { formatHM } from '../../domain/time'
import type { useI18n } from '../../i18n'

type Translate = ReturnType<typeof useI18n>['t']

export function formattedChange(ms: number, previous: number | null, t: Translate, lang: string) {
  if (previous === null) return t('wrapped.noBaseline')
  if (!previous) return ms > 0 ? `+${formatHM(ms)} · ${t('advancedStats.newActivity')}` : t('advancedStats.noActivity')
  const delta = ms - previous
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : ''
  const fraction = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 1 }).format(Math.abs(delta / previous))
  return `${sign}${formatHM(Math.abs(delta))} · ${sign}${fraction}`
}
