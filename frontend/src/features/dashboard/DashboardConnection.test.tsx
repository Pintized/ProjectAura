import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { accountsApi } from '@/api/accounts'
import { commit, getDb } from '@/api/mock/db'
import { setFaults } from '@/api/mock/faults'
import { profileApi } from '@/api/profile'
import { summaryApi } from '@/api/summary'
import { formatMoney } from '@/lib/format'
import { renderApp, signInAsDemo } from '@/test/utils'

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

async function openDashboard() {
  const utils = renderApp('/dashboard')
  await screen.findByRole('region', { name: 'Your balances' })
  return utils
}

describe('Dashboard connection alerts (UC-DASH-01 alt 4a, NFR-REL-001)', () => {
  it('asks the user to reconnect a broken connection instead of calling it a temporary outage', async () => {
    await signInAsDemo()
    await setInstitutionStatus('Houndstooth Bank', 'error')
    const summary = await summaryApi.get('30d')
    // Guard: the summary flags any non-"ok" account, which used to show the outage banner.
    expect(summary.stale).toBe(true)
    await openDashboard()

    const alert = await findAlert('A connection needs attention')
    expect(alert).toHaveTextContent('We can’t get new data from Houndstooth Bank, and trying again won’t fix it.')
    expect(within(alert).getByRole('link', { name: 'Go to Accounts' })).toHaveAttribute('href', '/accounts')
    expect(within(alert).queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByText('Showing your last successful update')).not.toBeInTheDocument()
    // Last-known-good numbers stay on screen, labeled as such.
    expect(within(screen.getByRole('region', { name: 'Your balances' })).getByText(formatMoney(summary.netWorthCents, { whole: true }))).toBeInTheDocument()
    expect(screen.getByText(/^Last successful update/)).toBeInTheDocument()
  })

  it('shows both alerts when one bank is unreachable and another needs relinking', async () => {
    await signInAsDemo()
    await setInstitutionStatus('Houndstooth Bank', 'error')
    await setInstitutionStatus('First Platypus Bank', 'stale')
    await openDashboard()

    const relink = await findAlert('A connection needs attention')
    expect(relink).toHaveTextContent('Houndstooth Bank')
    expect(relink).not.toHaveTextContent('First Platypus Bank')
    const stale = await findAlert('Showing your last successful update')
    expect(within(stale).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('does not promise an automatic retry when refresh is set to "Manual only"', async () => {
    await signInAsDemo()
    await profileApi.updatePreferences({ refreshCadence: 'manual' })
    setFaults({ aggregatorDown: true })
    await accountsApi.refresh().catch(() => undefined) // fails and marks accounts stale
    await openDashboard()

    const banner = await findAlert('Showing your last successful update')
    expect(await within(banner).findByText(/Choose Try again to check your bank now\./)).toBeInTheDocument()
    expect(banner).not.toHaveTextContent(/automatically|daily update/)
    expect(screen.queryByText('A connection needs attention')).not.toBeInTheDocument()
  })

  it('mentions the next daily check when refresh is daily', async () => {
    await signInAsDemo()
    await profileApi.updatePreferences({ refreshCadence: 'daily' })
    setFaults({ aggregatorDown: true })
    await accountsApi.refresh().catch(() => undefined)
    await openDashboard()

    const banner = await findAlert('Showing your last successful update')
    expect(await within(banner).findByText(/We’ll check again at your next daily update, or you can try again now\./)).toBeInTheDocument()
    expect(banner).not.toHaveTextContent(/automatically/)
  })
})
