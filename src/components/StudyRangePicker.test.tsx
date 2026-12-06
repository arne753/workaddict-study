import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { expect, it } from 'vitest'
import { studyRange, type StudyPeriod } from '../domain/studyRange'
import { StudyRangePicker } from './StudyRangePicker'

const today = new Date('2026-09-21T11:00:00Z')
const zone = 'Europe/Brussels'

function StudyRangeFixture() {
  const [value, setValue] = useState<StudyPeriod>({ preset: 'today' })
  return <StudyRangePicker range={studyRange(value, today, zone)} value={value} today={today} zone={zone} onChange={setValue} />
}

it('shows adjacent months, Monday first, today, and the complete selected custom range', () => {
  render(<StudyRangeFixture />)
  fireEvent.click(screen.getByRole('button', { name: /^Range: Today/ }))
  const dialog = screen.getByRole('dialog', { name: 'Range' })
  expect(within(dialog).getAllByRole('grid').map((grid) => grid.getAttribute('aria-label'))).toEqual(['September 2026', 'October 2026'])
  expect(within(dialog).getAllByRole('columnheader')[0]).toHaveAccessibleName('Monday')
  expect(within(dialog).getByRole('button', { name: /Monday, September 21/ })).toHaveAttribute('aria-current', 'date')
  fireEvent.click(within(dialog).getByRole('button', { name: /Thursday, October 1,/ }))
  fireEvent.click(within(dialog).getByRole('button', { name: /Tuesday, September 29/ }))
  expect(dialog.querySelectorAll('td[aria-selected="true"]')).toHaveLength(3)
  fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Range: Custom range, Sep 29.*Oct 1/ })).toHaveFocus()
})

it('navigates by keyboard and month buttons and recognizes a hand-selected Yesterday', () => {
  render(<StudyRangeFixture />)
  fireEvent.click(screen.getByRole('button', { name: /^Range: Today/ }))
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: 'Next month' }))
  expect(dialog.getByRole('grid', { name: 'November 2026' })).toBeVisible()
  fireEvent.click(dialog.getByRole('button', { name: 'Previous month' }))
  const current = dialog.getByRole('button', { name: /Monday, September 21/ })
  current.focus()
  fireEvent.keyDown(current, { key: 'ArrowLeft' })
  const yesterday = dialog.getByRole('button', { name: /Sunday, September 20/ })
  expect(yesterday).toHaveFocus()
  fireEvent.click(yesterday)
  fireEvent.click(yesterday)
  fireEvent.click(dialog.getByRole('button', { name: 'Apply' }))
  expect(screen.getByRole('button', { name: /^Range: Yesterday/ })).toHaveFocus()
})
