import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { server } from '@/api/mock/node'
import { renderWithProviders, signInAsDemo } from '@/test/utils'
import AccountsPage from '../AccountsPage'
import { SANDBOX_DIALOG_TITLE } from './SandboxLinkDialog'

// Talk to "the real backend": the launcher must not use the simulated Plaid dialog.
vi.mock('@/api/config', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/config')>()), IS_MOCK: false }))

describe('useLinkLauncher against the real backend (IS_MOCK false)', () => {
  it('explains that bank linking isn’t available yet, starts no link session, and returns focus on close', async () => {
    await signInAsDemo()
    const linkRequests: string[] = []
    const listener = ({ request }: { request: Request }) => {
      if (new URL(request.url).pathname.includes('/link/')) linkRequests.push(request.url)
    }
    server.events.on('request:start', listener)
    const { user } = renderWithProviders(<AccountsPage />, { path: '/accounts' })

    const opener = await screen.findByRole('button', { name: 'Link institution' })
    await user.click(opener)
    const dialog = await screen.findByRole('dialog', { name: 'Bank linking is coming soon' })
    expect(within(dialog).getByText(/Aura Economics never sees your password/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: SANDBOX_DIALOG_TITLE })).not.toBeInTheDocument()

    // The footer's Close button (the first "Close" is the × in the header).
    const [, close] = within(dialog).getAllByRole('button', { name: 'Close' })
    if (!close) throw new Error('Expected a footer Close button')
    await user.click(close)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(opener).toHaveFocus())

    server.events.removeListener('request:start', listener)
    expect(linkRequests).toEqual([])
  })
})
