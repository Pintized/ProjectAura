import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { accountsApi } from '@/api/accounts'
import { MOCK_BASE_PATH } from '@/api/config'
import { setFaults } from '@/api/mock/faults'
import { server } from '@/api/mock/node'
import { profileApi } from '@/api/profile'
import { renderWithProviders, signInAsDemo, signInAsNewUser } from '@/test/utils'
import AccountsPage from './AccountsPage'

function renderAccounts(url = '/accounts') {
  return renderWithProviders(<AccountsPage />, { path: '/accounts', url })
}

async function openUnlinkConfirm(user: ReturnType<typeof renderAccounts>['user'], institution: string) {
  await user.click(await screen.findByRole('button', { name: `Unlink ${institution}` }))
  return screen.findByRole('alertdialog', { name: `Unlink ${institution}?` })
}

describe('AccountsPage', () => {
  it('groups accounts by institution with balances, status, and detail links', async () => {
    await signInAsDemo()
    renderAccounts()

    expect(await screen.findByRole('heading', { level: 2, name: 'First Platypus Bank' })).toBeInTheDocument()
    const platypus = screen.getByRole('list', { name: 'First Platypus Bank accounts' })
    expect(within(platypus).getAllByRole('listitem')).toHaveLength(3)
    expect(within(platypus).getAllByText('Up to date')).toHaveLength(3)
    expect(within(platypus).getByText('owed')).toBeInTheDocument()
    expect(within(platypus).getAllByRole('button', { name: 'Available' }).length).toBeGreaterThan(0)

    const { items } = await accountsApi.list()
    const checking = items.find((a) => a.type === 'checking')
    if (!checking) throw new Error('Expected a checking account')
    expect(within(platypus).getByRole('link', { name: `Everyday Checking ending in ${checking.mask}` })).toHaveAttribute('href', `/accounts/${checking.id}`)

    expect(screen.getByRole('heading', { level: 2, name: 'Houndstooth Bank' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Totals' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'How linking keeps you safe' })).toBeInTheDocument()
    expect(screen.getByText(/never sees or stores your bank username or password/)).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('welcomes new users and shows the empty state with a link CTA', async () => {
    await signInAsNewUser()
    await profileApi.update({ onboardingComplete: true, riskTolerance: 'moderate', goals: ['emergency_fund'] })
    renderAccounts('/accounts?welcome=1')

    expect(await screen.findByText('You’re all set!')).toBeInTheDocument()
    expect(screen.getByText('Link your first account to fill in your dashboard.')).toBeInTheDocument()
    expect(await screen.findByText('No accounts linked yet')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Link your first account' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled()
  })

  it('unlinks every account of an institution after confirming', async () => {
    await signInAsDemo()
    const { user } = renderAccounts()

    await user.click(await screen.findByRole('button', { name: 'Unlink First Platypus Bank' }))
    let confirm = await screen.findByRole('alertdialog', { name: 'Unlink First Platypus Bank?' })
    expect(within(confirm).getByText(/actual bank accounts aren’t affected/)).toBeInTheDocument()

    // Cancelling keeps everything, and focus goes back to the button that opened the dialog.
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.getByRole('heading', { level: 2, name: 'First Platypus Bank' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Unlink First Platypus Bank' })).toHaveFocus())

    await user.click(screen.getByRole('button', { name: 'Unlink First Platypus Bank' }))
    confirm = await screen.findByRole('alertdialog', { name: 'Unlink First Platypus Bank?' })
    await user.click(within(confirm).getByRole('button', { name: 'Unlink First Platypus Bank' }))

    expect(await screen.findByText(/First Platypus Bank was unlinked/)).toBeInTheDocument()
    // The trigger is gone with the card, so focus lands on the confirmation rather than the page body.
    await waitFor(() => {
      expect(document.activeElement).not.toBe(document.body)
      expect(document.activeElement).toHaveTextContent(/^First Platypus Bank was unlinked/)
    })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 2, name: 'First Platypus Bank' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Houndstooth Bank' })).toBeInTheDocument()
    expect((await accountsApi.list()).items.map((a) => a.institutionName)).toEqual(['Houndstooth Bank'])
  })

  it('finishes unlinking on retry after one account fails, without re-unlinking the one already removed', async () => {
    let deletes = 0
    server.use(
      http.delete(`*${MOCK_BASE_PATH}/accounts/:accountId`, () => {
        deletes += 1
        // Fail the institution's second account once; every other call falls through to the mock backend.
        if (deletes === 2) return HttpResponse.json({ error: { code: 'server_error', message: 'The server had a problem.' } }, { status: 500 })
        return undefined
      }),
    )
    await signInAsDemo()
    const { user } = renderAccounts()
    const confirm = await openUnlinkConfirm(user, 'First Platypus Bank')
    const listed = () => within(confirm).getAllByRole('listitem').map((li) => li.textContent ?? '')
    expect(listed()).toHaveLength(3)

    await user.click(within(confirm).getByRole('button', { name: 'Unlink First Platypus Bank' }))
    expect(await within(confirm).findByRole('alert')).toHaveTextContent('Couldn’t unlink everything')
    // The checking account is gone, so the dialog now lists only what's still linked.
    await waitFor(() => expect(listed()).toHaveLength(2))
    expect(listed().some((text) => text.includes('Everyday Checking'))).toBe(false)

    await user.click(within(confirm).getByRole('button', { name: 'Unlink First Platypus Bank' }))
    expect(await screen.findByText(/First Platypus Bank was unlinked/)).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    // 1 removed + 1 failed, then only the 2 still linked: the removed account isn't asked for again.
    expect(deletes).toBe(4)
    expect((await accountsApi.list()).items.map((a) => a.institutionName)).toEqual(['Houndstooth Bank'])
  })

  it('treats an account that was already removed elsewhere as unlinked', async () => {
    await signInAsDemo()
    const { user } = renderAccounts()
    const confirm = await openUnlinkConfirm(user, 'First Platypus Bank')

    // Another tab unlinks one of its accounts; this page's list doesn't know yet, so the API answers 404 for it.
    const checking = (await accountsApi.list()).items.find((a) => a.name === 'Everyday Checking')
    if (!checking) throw new Error('Expected the demo checking account')
    await accountsApi.unlink(checking.id)

    await user.click(within(confirm).getByRole('button', { name: 'Unlink First Platypus Bank' }))
    expect(await screen.findByText(/First Platypus Bank was unlinked/)).toBeInTheDocument()
    expect(screen.queryByText('Couldn’t unlink everything')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 2, name: 'First Platypus Bank' })).not.toBeInTheDocument()
    expect((await accountsApi.list()).items.map((a) => a.institutionName)).toEqual(['Houndstooth Bank'])
  })

  it('shows last-known-good data with a stale banner when refresh fails (503, NFR-REL-001)', async () => {
    await signInAsDemo()
    const { user } = renderAccounts()
    await screen.findByRole('heading', { level: 2, name: 'First Platypus Bank' })

    setFaults({ aggregatorDown: true })
    await user.click(screen.getByRole('button', { name: 'Refresh' }))

    expect(await screen.findByText('Showing your last successful update')).toBeInTheDocument()
    expect(await screen.findAllByText('Out of date')).toHaveLength(4)
    expect(screen.getByText(/Last successful update/)).toBeInTheDocument()

    setFaults({ aggregatorDown: false })
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText('Showing your last successful update')).not.toBeInTheDocument())
    expect(screen.getAllByText('Up to date')).toHaveLength(4)
    expect(screen.getByText('Your accounts are up to date.')).toBeInTheDocument()
  })
})
