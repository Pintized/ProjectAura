import { screen, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { accountsApi } from '@/api/accounts'
import { MOCK_BASE_PATH } from '@/api/config'
import { server } from '@/api/mock/node'
import type { AccountType } from '@/api/schemas'
import { transactionsApi } from '@/api/transactions'
import { renderWithProviders, signInAsDemo } from '@/test/utils'
import AccountDetailPage from './AccountDetailPage'
import { categoryControlLabel } from '@/features/transactions/transactionLabels'

async function demoAccount(type: AccountType) {
  await signInAsDemo()
  const account = (await accountsApi.list()).items.find((a) => a.type === type)
  if (!account) throw new Error(`Expected a demo ${type} account`)
  return account
}

const count = new Intl.NumberFormat('en-US')

function renderDetail(accountId: string) {
  return renderWithProviders(<AccountDetailPage />, { path: '/accounts/:accountId', url: `/accounts/${accountId}` })
}

describe('AccountDetailPage', () => {
  it('shows holdings and allocation for an investment account', async () => {
    const account = await demoAccount('investment')
    const { user } = renderDetail(account.id)

    expect(await screen.findByRole('heading', { level: 1, name: 'Brokerage Account' })).toBeInTheDocument()
    expect(screen.getByText(/Houndstooth Bank/)).toBeInTheDocument()

    const holdings = await screen.findByRole('table', { name: 'Holdings in Brokerage Account' })
    for (const symbol of ['ATMX', 'AINT', 'ABND', 'CASH']) expect(within(holdings).getByRole('rowheader', { name: symbol })).toBeInTheDocument()
    expect(within(holdings).getByText('Aura Total Market Index Fund')).toBeInTheDocument()
    expect(within(holdings).getByRole('columnheader', { name: /^Unrealized gain/ })).toBeInTheDocument()
    // Cash has no cost basis, so its gain is shown as "—".
    expect(within(holdings).getByText('Not available')).toBeInTheDocument()

    expect(screen.getByRole('heading', { level: 2, name: 'Allocation' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /Stocks \d+%, Bonds \d+%, Cash \d+%/ })).toBeInTheDocument()

    // Every chart has a table twin.
    const allocationToggle = screen.getByRole('button', { name: 'Table view Allocation' })
    await user.click(allocationToggle)
    const allocation = screen.getByRole('table', { name: 'Brokerage Account allocation by asset class' })
    expect(within(allocation).getByRole('rowheader', { name: 'Stocks' })).toBeInTheDocument()
    expect(within(allocation).getByRole('rowheader', { name: 'Bonds' })).toBeInTheDocument()
  })

  it('lists only that account’s transactions for a checking account', async () => {
    const account = await demoAccount('checking')
    const filtered = await transactionsApi.list({ accountId: account.id, pageSize: 25 })
    const all = await transactionsApi.list({ pageSize: 1 })
    // Guard: the filter must change the result, or the UI checks below couldn't tell the two apart.
    expect(filtered.total).toBeLessThan(all.total)
    const { user } = renderDetail(account.id)

    // The page keeps its one h1 while the account list loads (NFR-UI-001).
    expect(screen.getByRole('heading', { level: 1, name: 'Account details' })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { level: 1, name: 'Everyday Checking' })).toBeInTheDocument()
    const list = await screen.findByRole('list', { name: 'Transactions for Everyday Checking' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(25)
    expect(screen.getByText(`Showing 1–25 of ${count.format(filtered.total)}`)).toBeInTheDocument()
    // The rows on screen are exactly the account's first page, in order.
    expect(within(list).getAllByRole('combobox', { name: /^Category for / }).map((select) => select.getAttribute('aria-label'))).toEqual(
      filtered.items.map(categoryControlLabel),
    )
    expect(screen.getByRole('link', { name: 'Search and filter' })).toHaveAttribute('href', `/transactions?accountId=${account.id}`)

    // The reusable table pages by itself when the page isn't controlled.
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText(`Showing 26–50 of ${count.format(filtered.total)}`)).toBeInTheDocument()
  })

  it('keeps a page heading and offers a retry when the account list fails to load', async () => {
    server.use(http.get(`*${MOCK_BASE_PATH}/accounts`, () => HttpResponse.json({ error: { code: 'server_error', message: 'The server had a problem.' } }, { status: 500 })))
    await signInAsDemo()
    renderDetail('acc_any')

    const error = await screen.findByRole('alert')
    expect(error).toHaveTextContent('We couldn’t load this account')
    expect(within(error).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Account details'])
    expect(screen.getByRole('link', { name: 'All accounts' })).toHaveAttribute('href', '/accounts')
  })

  it('shows "Account not found" for an unknown id', async () => {
    await signInAsDemo()
    renderDetail('acc_does_not_exist')

    expect(await screen.findByRole('heading', { level: 1, name: 'Account not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to accounts' })).toHaveAttribute('href', '/accounts')
  })
})
