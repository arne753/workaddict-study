import { fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import '../../i18n'
import { createMemoryAdapter } from '../../storage'
import { renderWithSession } from '../../test/renderWithSession'
import SettingsPage from './SettingsPage'

describe('Settings about section', () => {
  it('shows version, author and project links to a worker in demo mode', async () => {
    const bob = { login: 'bob', avatarUrl: null }
    const adapter = createMemoryAdapter(bob, { collaborators: [bob], admins: [] })
    await renderWithSession(<SettingsPage />, adapter)

    await screen.findByText('Worker')
    const summary = screen.getByText('About', { selector: 'summary' })
    fireEvent.click(summary)
    const about = summary.closest('details')!
    expect(screen.queryByText('Advanced / Data Management')).toBeNull()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
    expect(within(about).getByText(`v${__APP_VERSION__}`)).toBeInTheDocument()
    expect(within(about).getByRole('link', { name: 'Benedikt Lehner' })).toHaveAttribute(
      'href',
      'https://github.com/BenediktLehner',
    )
    expect(within(about).getByRole('link', { name: 'arne753/workaddict-study' })).toHaveAttribute(
      'href',
      'https://github.com/arne753/workaddict-study',
    )
    expect(within(about).getByRole('link', { name: 'Report an issue' })).toHaveAttribute(
      'href',
      'https://github.com/arne753/workaddict-study/issues',
    )
    expect(within(about).getByRole('link', { name: 'Security policy' })).toHaveAttribute(
      'href',
      'https://github.com/arne753/workaddict-study/blob/main/SECURITY.md',
    )
    expect(within(about).getByRole('link', { name: 'AGPL-3.0' })).toHaveAttribute(
      'href',
      'https://github.com/arne753/workaddict-study/blob/main/LICENSE',
    )
  })

  it('keeps administrator data tools collapsed and removes AI and role administration from Settings', async () => {
    const alice = { login: 'alice', avatarUrl: null }
    const adapter = createMemoryAdapter(alice, { admins: ['alice'] })
    await renderWithSession(<SettingsPage />, adapter)
    const summary = await screen.findByText('Advanced / Data Management', { selector: 'summary' })
    expect(summary.closest('details')).not.toHaveAttribute('open')
    expect(screen.queryByRole('button', { name: 'Import from Clockify' })).toBeNull()
    fireEvent.click(summary)
    expect(await screen.findByRole('button', { name: 'Import from Clockify' })).toBeInTheDocument()
    expect(screen.queryByText('AI assistants')).toBeNull()
    expect(screen.queryByRole('combobox', { name: /Role of/ })).toBeNull()
  })
})
