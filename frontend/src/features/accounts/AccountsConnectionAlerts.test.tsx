import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { accountsApi } from '@/api/accounts'
import { commit, getDb } from '@/api/mock/db'
import { setFaults } from '@/api/mock/faults'
import { server } from '@/api/mock/node'
import { profileApi } from '@/api/profile'
import { renderWithProviders, signInAsDemo } from '@/test/utils'
import AccountDetailPage from './AccountDetailPage'
import AccountsPage from './AccountsPage'

/** Put the demo user's accounts at one institution into a status, the way the real backend would report it. */
async function setInstitutionStatus(institutionName: string, status: 'ok' | 'stale' | 'error') {
  const db = await getDb()
  for (const account of db.accounts) if (account.institutionName === institutionName) account.status = status
  commit(db)
}

/** The alert (role="alert") that contains `text`. */
async function findAlert(text: string) {
  const title = await screen.findByText(text)
  const alert = screen.getAllByRole('alert').find((a) => a.contains(title))
  if (!alert) throw new Error(`No alert contains "${text}"`)
  return alert
}

async function demoAccountAt(institutionName: string) {
  const account = (await accountsApi.list()).items.find((a) => a.institutionName === institutionName)
  if (!account) throw new Error(`Expected a demo account at ${institutionName}`)
  return account
}

describe('AccountsPage connection alerts (NFR-REL-001)', () => {
  it('flags a connection that needs relinking at the top of the page, apart from the outage banner', async () => {
    await signInAsDemo()
    await setInstitutionStatus('Houndstooth Bank', 'error')
    renderWithProviders(<AccountsPage />, { path: '/accounts' })

    const alert = await findAlert('A connection needs attention')
    expect(alert).toHaveTextContent('Houndstooth Bank')
    expect(alert).toHaveTextContent('To reconnect, unlink it below, then link it again.')
    // Already on the Accounts page: no link back to it, and no "Try again" that can't help.
    expect(within(alert).queryByRole('link')).not.toBeInTheDocument()
    expect(within(alert).queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByText('Showing your last successful update')).not.toBeInTheDocument()
    // Its numbers are last-known-good too, so the timestamp says so.
    expect(screen.getByText(/^Last successful update/)).toBeInTheDocument()
  })

  it('does not promise an automatic retry on "Manual only" refresh', async () => {
    await signInAsDemo()
    await profileApi.updatePreferences({ refreshCadence: 'manual' })
    setFaults({ aggregatorDown: true })
    await accountsApi.refresh().catch(() => undefined)
    renderWithProviders(<AccountsPage />, { path: '/accounts' })

    const banner = await findAlert('Showing your last successful update')
    expect(await within(banner).findByText(/Choose Try again to check your bank now\./)).toBeInTheDocument()
    expect(banner).not.toHaveTextContent(/automatically/)
    expect(screen.queryByText('A connection needs attention')).not.toBeInTheDocument()
  })
})

describe('AccountDetailPage connection alerts (NFR-REL-001)', () => {
  it('offers Try again on a stale account, and clears the banner once the bank is back', async () => {
    await signInAsDemo()
    setFaults({ aggregatorDown: true })
    await accountsApi.refresh().catch(() => undefined)
    const account = await demoAccountAt('First Platypus Bank')
    const { user } = renderWithProviders(<AccountDetailPage />, { path: '/accounts/:accountId', url: `/accounts/${account.id}` })

    const banner = await findAlert('Showing your last successful update')
    expect(banner).not.toHaveTextContent(/automatically/)
    setFaults({ aggregatorDown: false })
    await user.click(within(banner).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText('Showing your last successful update')).not.toBeInTheDocument())
    expect(screen.getByText('Your accounts are up to date.')).toBeInTheDocument()
    expect(screen.getByText('Up to date')).toBeInTheDocument()
  })

  it('explains a retry that fails for a reason other than the bank being down', async () => {
    await signInAsDemo()
    setFaults({ aggregatorDown: true })
    await accountsApi.refresh().catch(() => undefined)
    server.use(
      http.post('*/api/v1/accounts/refresh', () =>
        HttpResponse.json({ error: { code: 'server_error', message: 'The server had a problem.' } }, { status: 500 }),
      ),
    )
    const account = await demoAccountAt('First Platypus Bank')
    const { user } = renderWithProviders(<AccountDetailPage />, { path: '/accounts/:accountId', url: `/accounts/${account.id}` })

    const banner = await findAlert('Showing your last successful update')
    await user.click(within(banner).getByRole('button', { name: 'Try again' }))
    const failed = await findAlert('We couldn’t refresh your accounts')
    expect(within(failed).getByText('The server had a problem.')).toBeInTheDocument()
  })

  it('points a relink-needed account to the Accounts page, with no Try again', async () => {
    await signInAsDemo()
    await setInstitutionStatus('Houndstooth Bank', 'error')
    const account = await demoAccountAt('Houndstooth Bank')
    renderWithProviders(<AccountDetailPage />, { path: '/accounts/:accountId', url: `/accounts/${account.id}` })

    const alert = await findAlert('This connection needs attention')
    expect(within(alert).getByRole('link', { name: 'Go to Accounts' })).toHaveAttribute('href', '/accounts')
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(screen.queryByText('Showing your last successful update')).not.toBeInTheDocument()
  })
})
