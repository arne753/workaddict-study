import { useMemo } from 'react'
import { format } from '../../domain/zoned'
import { useI18n } from '../../i18n'

const WEEKDAYS = Array.from({ length: 7 }, (_, index) => Date.UTC(2024, 0, index + 1))

export function useWeekdays() {
  const { locale } = useI18n()
  return useMemo(() => WEEKDAYS.map((date) => ({
    short: format(date, 'EEE', { locale }, 'UTC'), long: format(date, 'EEEE', { locale }, 'UTC'),
  })), [locale])
}
