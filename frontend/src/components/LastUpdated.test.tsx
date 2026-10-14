import { screen, within } from '@testing-library/react'
import { http } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import { server } from '@/api/mock/node'
import { profileApi } from '@/api/profile'
import type { Account } from '@/api/schemas'
import { renderWithProviders, signInAsDemo } from '@/test/utils'
import { RelinkNeededBanner, StaleDataBanner } from './LastUpdated'
import { Button } from './ui/Button'

const AT = '2026-10-06T14:30:00.000Z'
const tryAgain = <Button size="sm">Try again</Button>

async function findBanner() {
  const title = await screen.findByText('Showing your last successful update')
  const alert = screen.getAllByRole('alert').find((a) => a.contains(title))
  if (!alert) throw new Error('No stale-data alert')
  return alert
}

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

describe('StaleDataBanner (UC-DASH-01 alt 4a, NFR-REL-001)', () => {
  it('never promises an automatic retry to someone on "Manual only" refresh', async () => {
    await signInAsDemo()
    await profileApi.updatePreferences({ refreshCadence: 'manual' })
    renderWithProviders(<StaleDataBanner at={AT} action={tryAgain} />)

    const banner = await findBanner()
    expect(await within(banner).findByText(/Choose Try again to check your bank now\./)).toBeInTheDocument()
    expect(banner).not.toHaveTextContent(/automatically|daily update/)
    expect(within(banner).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('mentions the next daily check when refresh is daily', async () => {
    await signInAsDemo()
    await profileApi.updatePreferences({ refreshCadence: 'daily' })
    renderWithProviders(<StaleDataBanner at={AT} action={tryAgain} />)

    const banner = await findBanner()
    expect(await within(banner).findByText(/We’ll check again at your next daily update, or you can try again now\./)).toBeInTheDocument()
    expect(banner).not.toHaveTextContent(/automatically/)
  })

  it('says where to refresh when the banner has no Try again button', async () => {
    await signInAsDemo()
    await profileApi.updatePreferences({ refreshCadence: 'manual' })
    renderWithProviders(<StaleDataBanner at={AT} />)

    const banner = await findBanner()
    expect(await within(banner).findByText(/Press Refresh on the Accounts page/)).toBeInTheDocument()
    expect(within(banner).queryByRole('button')).not.toBeInTheDocument()
  })

  it('promises nothing while preferences are still loading', async () => {
    await signInAsDemo()
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = () => resolve()
    })
    server.use(
      http.get('*/api/v1/me/preferences', async () => {
        await gate
      }),
    )
    cleanups.push(() => release())
    renderWithProviders(<StaleDataBanner at={AT} action={tryAgain} />)

    const banner = await findBanner()
    expect(banner).toHaveTextContent('Choose Try again to check your bank now.')
    expect(banner).not.toHaveTextContent(/automatically|daily update/)
  })
})

const account = (institutionName: string, status: Account['status']) => ({ institutionName, status })

describe('RelinkNeededBanner', () => {
  it('renders nothing while every connection is fine or only temporarily stale', () => {
    renderWithProviders(<RelinkNeededBanner accounts={[account('First Platypus Bank', 'ok'), account('Houndstooth Bank', 'stale')]} />)
    expect(screen.queryByText('A connection needs attention')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('names the bank that needs relinking and links to the Accounts page', () => {
    renderWithProviders(
      <RelinkNeededBanner
        accounts={[account('Houndstooth Bank', 'error'), account('Houndstooth Bank', 'error'), account('First Platypus Bank', 'ok')]}
      />,
    )
    const alert = screen.getByRole('alert')
    expect(within(alert).getByText('A connection needs attention')).toBeInTheDocument()
    expect(alert).toHaveTextContent('We can’t get new data from Houndstooth Bank, and trying again won’t fix it.')
    expect(alert).toHaveTextContent('Reconnect it on the Accounts page: unlink it, then link it again.')
    expect(within(alert).getByRole('link', { name: 'Go to Accounts' })).toHaveAttribute('href', '/accounts')
    expect(within(alert).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('handles several banks, and drops the link on the Accounts page itself', () => {
    renderWithProviders(<RelinkNeededBanner accounts={[account('First Platypus Bank', 'error'), account('Houndstooth Bank', 'error')]} onAccountsPage />)
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('We can’t get new data from First Platypus Bank and Houndstooth Bank')
    expect(alert).toHaveTextContent('To reconnect, unlink each one below, then link it again.')
    expect(within(alert).queryByRole('link')).not.toBeInTheDocument()
  })
})
