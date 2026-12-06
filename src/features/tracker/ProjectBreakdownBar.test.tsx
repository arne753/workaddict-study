import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import '../../i18n'
import type { Project } from '../../domain/types'
import { ProjectBreakdownBar } from './ProjectBreakdownBar'

it('uses the leader as the width denominator and the member as the tooltip denominator', async () => {
  const user = userEvent.setup()
  const archived: Project = { id: 'physics', name: 'Physics', archived: true, color: '#3344ff' }
  const durations = new Map([['physics', 70_000], [null, 20_000], ['deleted', 10_000]])
  render(<ProjectBreakdownBar login="alice" total={100_000} maximum={200_000} durations={durations}
    project={(id) => id === archived.id ? archived : undefined} />)

  const bar = screen.getByRole('button', { name: 'Project breakdown for alice' })
  const segments = bar.querySelectorAll('.team-project-segment')
  expect([...segments].map((segment) => (segment as HTMLElement).style.width)).toEqual(['35%', '10%', '5%'])
  expect(segments[0]).toHaveStyle({ backgroundColor: 'rgb(51, 68, 255)' })
  await user.tab()
  expect(bar).toHaveFocus()
  const tip = screen.getByRole('tooltip')
  expect(bar).toHaveAttribute('aria-describedby', tip.id)
  expect(tip).toHaveTextContent('Total: 00:01:40')
  expect(within(tip).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'Physics00:01:1070.00%', 'No project00:00:2020.00%', 'Removed project (deleted)00:00:1010.00%',
  ])
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
})
