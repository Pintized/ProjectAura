import { screen, waitFor, within } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { accountsApi } from '@/api/accounts'
import { MOCK_BASE_PATH } from '@/api/config'
import { setFaults } from '@/api/mock/faults'
import { SANDBOX_PASSWORD, SANDBOX_USERNAME } from '@/api/mock/institutions'
import { server } from '@/api/mock/node'
import { profileApi } from '@/api/profile'
import { renderWithProviders, signInAsDemo, signInAsNewUser } from '@/test/utils'
import AccountsPage from '../AccountsPage'
import { SANDBOX_DIALOG_TITLE } from './SandboxLinkDialog'

async function signInOnboardedWithoutAccounts() {
  await signInAsNewUser()
  await profileApi.update({ onboardingComplete: true, riskTolerance: 'moderate', goals: ['emergency_fund'] })
}

function renderAccounts(url = '/accounts') {
  return renderWithProviders(<AccountsPage />, { path: '/accounts', url })
}

/** Drive the simulated Plaid dialog up to submitting the bank sign-in. */
async function linkThroughSandbox(
  user: UserEvent,
  institution: string,
  { username = SANDBOX_USERNAME, password = SANDBOX_PASSWORD, opener = 'Link institution' }: { username?: string; password?: string; opener?: string } = {},
) {
  await user.click(await screen.findByRole('button', { name: opener }))
  const dialog = await screen.findByRole('dialog', { name: SANDBOX_DIALOG_TITLE })
  await user.click(await within(dialog).findByRole('button', { name: new RegExp(`^${institution}`) }))
  await user.type(within(dialog).getByLabelText('Username'), username)
  await user.type(within(dialog).getByLabelText('Password'), password)
  await user.click(within(dialog).getByRole('button', { name: 'Connect' }))
  return dialog
}

/** Record every request the app sends to the (mock) API, with its body. */
function recordRequests() {
  const pending: Array<Promise<{ url: string; method: string; body: string }>> = []
  const listener = ({ request }: { request: Request }) => {
    pending.push(request.clone().text().then((body) => ({ url: request.url, method: request.method, body })))
  }
  server.events.on('request:start', listener)
  return {
    stop: async () => {
      server.events.removeListener('request:start', listener)
      return Promise.all(pending)
    },
  }
}

describe('linking an institution (UC-DASH-01)', () => {
  it('links Tartan Bank with the sandbox credentials and shows its accounts on /accounts', async () => {
    await signInOnboardedWithoutAccounts()
    const { user } = renderAccounts()
    expect(await screen.findByText('No accounts linked yet')).toBeInTheDocument()

    const dialog = await linkThroughSandbox(user, 'Tartan Bank')
    expect(await within(dialog).findByRole('heading', { name: 'Tartan Bank is linked' })).toBeInTheDocument()
    expect(within(dialog).getByText('Everyday Checking')).toBeInTheDocument()
    expect(within(dialog).getByText('Rewards Credit Card')).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByRole('heading', { level: 2, name: 'Tartan Bank' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Everyday Checking/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Rewards Credit Card/ })).toBeInTheDocument()
    expect(screen.queryByText('No accounts linked yet')).not.toBeInTheDocument()
    // Focus goes back to the header button that opened the dialog.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Link institution' })).toHaveFocus())
  })

  it('moves focus to the confirmation when the empty state’s button that opened linking is gone', async () => {
    await signInOnboardedWithoutAccounts()
    const { user } = renderAccounts()

    const dialog = await linkThroughSandbox(user, 'Tartan Bank', { opener: 'Link your first account' })
    await user.click(await within(dialog).findByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    expect(screen.queryByRole('button', { name: 'Link your first account' })).not.toBeInTheDocument()
    await waitFor(() => {
      expect(document.activeElement).not.toBe(document.body)
      expect(document.activeElement).toHaveTextContent(/^Tartan Bank is linked\. Its balances and transactions now appear/)
    })
  })

  it('offers a retry when a secure connection can’t be started (POST /link/token fails)', async () => {
    let tokenRequests = 0
    server.use(
      http.post(`*${MOCK_BASE_PATH}/link/token`, () => {
        tokenRequests += 1
        // Fail the first attempt only; the retry falls through to the mock backend.
        if (tokenRequests === 1) return HttpResponse.json({ error: { code: 'server_error', message: 'The server had a problem.' } }, { status: 500 })
        return undefined
      }),
    )
    await signInOnboardedWithoutAccounts()
    const { user } = renderAccounts()

    await user.click(await screen.findByRole('button', { name: 'Link institution' }))
    const dialog = await screen.findByRole('dialog', { name: SANDBOX_DIALOG_TITLE })
    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('We couldn’t start a secure connection')
    expect(alert).toHaveTextContent('The server had a problem. Nothing was linked.')

    await user.click(within(dialog).getByRole('button', { name: 'Try again' }))
    expect(await within(dialog).findByRole('heading', { name: 'Choose your bank' })).toBeInTheDocument()
    expect(tokenRequests).toBe(2)
    expect((await accountsApi.list()).items).toHaveLength(0)
  })

  it('shows "Linking failed" for wrong credentials and links nothing (alt flow 3a)', async () => {
    await signInOnboardedWithoutAccounts()
    const { user } = renderAccounts()
    const recorder = recordRequests()

    const dialog = await linkThroughSandbox(user, 'Tartan Bank', { password: 'not-the-password' })
    expect(await within(dialog).findByRole('heading', { name: 'Linking failed' })).toBeInTheDocument()
    expect(within(dialog).getByText(/The bank didn’t accept those credentials/)).toBeInTheDocument()

    const requests = await recorder.stop()
    expect(requests.some((r) => r.url.includes('/link/exchange'))).toBe(false)
    expect((await accountsApi.list()).items).toHaveLength(0)

    // Both recovery paths are offered.
    await user.click(within(dialog).getByRole('button', { name: 'Try again' }))
    expect(within(dialog).getByLabelText('Username')).toHaveValue('')
    expect(within(dialog).getByRole('heading', { name: 'Sign in to Tartan Bank' })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Choose a different bank' }))
    expect(within(dialog).getByRole('heading', { name: 'Choose your bank' })).toBeInTheDocument()
  })

  it('never sends the bank username or password to our API, only the public token (NFR1 / R-02)', async () => {
    await signInOnboardedWithoutAccounts()
    const { user } = renderAccounts()
    const recorder = recordRequests()

    const dialog = await linkThroughSandbox(user, 'Tartan Bank')
    await within(dialog).findByRole('heading', { name: 'Tartan Bank is linked' })
    const requests = await recorder.stop()

    const exchange = requests.find((r) => r.method === 'POST' && r.url.endsWith('/link/exchange'))
    if (!exchange) throw new Error('Expected a POST /link/exchange request')
    const body: unknown = JSON.parse(exchange.body)
    expect(body).toEqual({ publicToken: expect.stringMatching(/^public-sandbox-.+/), institutionId: 'ins_mock_tartan', institutionName: 'Tartan Bank' })
    for (const request of requests) {
      for (const sent of [request.url, request.body]) {
        expect(sent).not.toContain(SANDBOX_USERNAME)
        expect(sent).not.toContain(SANDBOX_PASSWORD)
        expect(sent).not.toMatch(/username|password/i)
      }
    }
  })

  it('explains when the institution is already linked (409 already_linked)', async () => {
    await signInAsDemo()
    const { user } = renderAccounts()
    const before = (await accountsApi.list()).items.length

    const dialog = await linkThroughSandbox(user, 'First Platypus Bank')
    expect(await within(dialog).findByRole('heading', { name: 'First Platypus Bank is already linked' })).toBeInTheDocument()
    expect(within(dialog).getByText(/First Platypus Bank is already linked\. Its accounts are already on your Accounts page/)).toBeInTheDocument()
    expect((await accountsApi.list()).items).toHaveLength(before)

    await user.click(within(dialog).getByRole('button', { name: 'Choose a different bank' }))
    expect(within(dialog).getByRole('heading', { name: 'Choose your bank' })).toBeInTheDocument()
  })

  it('offers a retry when the bank-data provider is down (503 aggregator_unavailable)', async () => {
    await signInOnboardedWithoutAccounts()
    setFaults({ aggregatorDown: true })
    const { user } = renderAccounts()

    const dialog = await linkThroughSandbox(user, 'Tartan Bank')
    expect(await within(dialog).findByRole('heading', { name: 'We couldn’t reach the bank-data provider' })).toBeInTheDocument()
    expect(within(dialog).getByText(/Nothing was linked/)).toBeInTheDocument()
    expect((await accountsApi.list()).items).toHaveLength(0)

    setFaults({ aggregatorDown: false })
    await user.click(within(dialog).getByRole('button', { name: 'Try again' }))
    expect(await within(dialog).findByRole('heading', { name: 'Tartan Bank is linked' })).toBeInTheDocument()
  })

  it('validates that both sandbox credentials are entered', async () => {
    await signInOnboardedWithoutAccounts()
    const { user } = renderAccounts()
    await user.click(await screen.findByRole('button', { name: 'Link institution' }))
    const dialog = await screen.findByRole('dialog', { name: SANDBOX_DIALOG_TITLE })
    await user.click(await within(dialog).findByRole('button', { name: /^Houndstooth Bank/ }))
    expect(within(dialog).getByText('Never enter real bank credentials')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Connect' }))
    expect(await within(dialog).findByText('Enter the username')).toBeInTheDocument()
    expect(within(dialog).getByText('Enter the password')).toBeInTheDocument()
  })
})
