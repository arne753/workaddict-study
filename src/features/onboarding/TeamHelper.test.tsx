import { fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import '../../i18n'
import { createMemoryAdapter, MemoryFileStore } from '../../storage'
import { enableGitHubApp } from '../../test/githubApp'
import { renderWithSession } from '../../test/renderWithSession'
import type { Session } from '../auth/session'
import { TeamHelper } from './TeamHelper'

const alice = { login: 'alice', avatarUrl: null }
const bob = { login: 'bob', avatarUrl: null }

function adapterFor(me: typeof alice) {
  return createMemoryAdapter(me, {
    store: new MemoryFileStore(),
    collaborators: [alice, bob],
    admins: ['alice'],
  })
}

const orgSession: Session = {
  mode: 'github',
  token: 'github_pat_x',
  repo: 'my-team/time-data',
  branch: 'main',
  ownerType: 'Organization',
}

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

describe('TeamHelper', () => {
  it('gives owners of an organization repo the sign-in link and GitHub invite destination', async () => {
    await renderWithSession(<TeamHelper />, adapterFor(alice), client(), orgSession)
    fireEvent.click(await screen.findByRole('button', { name: 'Invite a member' }))
    expect(screen.getByRole('dialog', { name: 'Invite a member' })).toBeInTheDocument()
    expect((screen.getByRole('textbox', { name: 'Copy link' }) as HTMLInputElement).value).toMatch(
      /#\/join\?repo=my-team\/time-data$/,
    )
    expect(screen.getByRole('link', { name: /Open People/ })).toHaveAttribute(
      'href',
      'https://github.com/orgs/my-team/people',
    )
    expect(screen.queryByRole('link', { name: /Open pending requests/ })).toBeNull()
  })

  it('is hidden for members without admin permission', async () => {
    await renderWithSession(<TeamHelper />, adapterFor(bob), client(), orgSession)
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByRole('button', { name: 'Invite a member' })).toBeNull()
  })

  it('gives owners of a personal repo the invite link for collaborators', async () => {
    await renderWithSession(<TeamHelper />, adapterFor(alice), client(), {
      ...orgSession,
      repo: 'alice/time-data',
      ownerType: 'User',
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Invite a member' }))
    expect(screen.getByRole('dialog', { name: 'Invite a member' })).toBeInTheDocument()
    expect((screen.getByRole('textbox', { name: 'Copy link' }) as HTMLInputElement).value).toMatch(
      /#\/join\?repo=alice\/time-data&kind=user$/,
    )
    expect(screen.getByRole('link', { name: /Open collaborators/ })).toHaveAttribute(
      'href',
      'https://github.com/alice/time-data/settings/access',
    )
    expect(screen.queryByRole('link', { name: /Open pending requests/ })).toBeNull()
  })

  it('invites members of a personal repo without a token when they can sign in with GitHub', async () => {
    enableGitHubApp()
    const user = userEvent.setup()
    await renderWithSession(<TeamHelper />, adapterFor(alice), client(), {
      ...orgSession,
      repo: 'alice/time-data',
      ownerType: 'User',
    })
    await user.click(await screen.findByRole('button', { name: 'Invite a member' }))
    await user.click(screen.getByRole('button', { name: 'Copy message' }))
    expect(await navigator.clipboard.readText()).toMatch(/sign in with your GitHub account/)
    expect(await navigator.clipboard.readText()).not.toMatch(/classic|AI assistant/)
  })

  it('is hidden for old sessions without an owner type', async () => {
    await renderWithSession(<TeamHelper />, adapterFor(alice), client(), {
      ...orgSession,
      ownerType: undefined,
    })
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByRole('button', { name: 'Invite a member' })).toBeNull()
  })
})
