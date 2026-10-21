import { act, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/api/mock/node'
import { renderWithProviders, signInAsNewUser } from '@/test/utils'
import AccountsPage from '../AccountsPage'
import { PLAID_DIALOG_TITLE } from './PlaidLinkDialog'
import { SANDBOX_DIALOG_TITLE } from './SandboxLinkDialog'

// Talk to "the real backend": the launcher must use real Plaid Link, not the simulated sandbox dialog.
vi.mock('@/api/config', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/config')>()), IS_MOCK: false }))

/** Plaid's window is an iframe that can't run in a test browser, so stand in for the library and drive its callbacks. */
interface FakePlaid {
  options: null | {
    token: string | null
    onSuccess: (publicToken: string | null, metadata: unknown) => void
    onExit: (error: unknown, metadata: unknown) => void
  }
  open: ReturnType<typeof vi.fn>
  error: Error | null
}
const plaid = vi.hoisted<FakePlaid>(() => ({ options: null, open: vi.fn(), error: null }))
vi.mock('react-plaid-link', () => ({
  usePlaidLink: (options: NonNullable<FakePlaid['options']>) => {
    plaid.options = options
    return { open: plaid.open, ready: options.token !== null && plaid.error === null, error: plaid.error, exit: vi.fn(), submit: vi.fn() }
  },
}))

const BANK = { name: 'First Platypus Bank', institution_id: 'ins_mock_platypus' }
const METADATA = { institution: BANK, accounts: [], link_session_id: 'session-1' }

let requests: Array<{ method: string; path: string; body: Promise<string> }> = []
const listener = ({ request }: { request: Request }) => {
  requests.push({ method: request.method, path: new URL(request.url).pathname, body: request.clone().text() })
}
const count = (suffix: string) => requests.filter((r) => r.path.endsWith(suffix)).length
const exchangeBodies = () => Promise.all(requests.filter((r) => r.path.endsWith('/link/exchange')).map((r) => r.body))

beforeEach(() => {
  requests = []
  plaid.options = null
  plaid.error = null
  plaid.open.mockClear()
  server.events.on('request:start', listener)
})
afterEach(() => server.events.removeListener('request:start', listener))

async function startLinking() {
  await signInAsNewUser()
  const utils = renderWithProviders(<AccountsPage />, { path: '/accounts' })
  const opener = await screen.findByRole('button', { name: 'Link institution' })
  await utils.user.click(opener)
  return { ...utils, opener }
}

/** Link, and wait until Plaid's window would be open. */
async function startAndOpenPlaid() {
  const utils = await startLinking()
  await waitFor(() => expect(plaid.open).toHaveBeenCalledTimes(1))
  return utils
}

const succeed = (publicToken: string | null = 'public-sandbox-abc123', metadata: unknown = METADATA) => act(() => plaid.options?.onSuccess(publicToken, metadata))
const exit = (error: unknown = null) => act(() => plaid.options?.onExit(error, {}))

describe('useLinkLauncher against the real backend (IS_MOCK false)', () => {
  it('asks our server for a link token, opens Plaid with it, and hides its own dialog while Plaid is open', async () => {
    await startAndOpenPlaid()
    expect(count('/link/token')).toBe(1)
    expect(plaid.options?.token).toMatch(/^link-sandbox-/)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument() // a modal focus trap would steal focus from Plaid's window
    expect(screen.queryByRole('dialog', { name: SANDBOX_DIALOG_TITLE })).not.toBeInTheDocument()
  })

  it('exchanges the public token, sends only the public token and the institution, and shows the new accounts', async () => {
    const { user } = await startAndOpenPlaid()
    await succeed()

    expect(await screen.findByRole('heading', { name: 'First Platypus Bank is linked' })).toBeInTheDocument()
    expect(await screen.findByText(/these \d+ accounts/)).toBeInTheDocument()
    const bodies = await exchangeBodies()
    expect(bodies).toHaveLength(1)
    // NFR1 / R-02: nothing but these three fields ever goes to our API.
    expect(JSON.parse(bodies[0]!)).toEqual({ publicToken: 'public-sandbox-abc123', institutionId: 'ins_mock_platypus', institutionName: 'First Platypus Bank' })

    await user.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByText(/First Platypus Bank is linked\. Its balances/)).toBeInTheDocument() // the page's own notice
  })

  it('just closes, linking nothing, when Plaid is closed without an error, and returns focus to the opener', async () => {
    const { opener } = await startAndOpenPlaid()
    await exit(null)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(opener).toHaveFocus())
    expect(count('/link/exchange')).toBe(0)
  })

  it('shows "Linking failed" when Plaid reports an error, and Try again starts over with a fresh link token', async () => {
    const { user } = await startAndOpenPlaid()
    await exit({ error_type: 'ITEM_ERROR', error_code: 'INVALID_CREDENTIALS', error_message: 'The credentials were wrong.', display_message: null })

    const dialog = await screen.findByRole('dialog', { name: PLAID_DIALOG_TITLE })
    expect(dialog).toHaveTextContent('Linking failed')
    expect(dialog).toHaveTextContent('The credentials were wrong. Nothing was linked.')
    expect(count('/link/exchange')).toBe(0)

    const firstToken = plaid.options?.token
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(plaid.open).toHaveBeenCalledTimes(2)) // Plaid opens again
    expect(count('/link/token')).toBe(2)
    expect(plaid.options?.token).not.toBe(firstToken)
  })

  it('prefers the plain-language message Plaid supplies', async () => {
    await startAndOpenPlaid()
    await exit({ error_type: 'ITEM_ERROR', error_code: 'X', error_message: 'technical text', display_message: 'Your bank is down for maintenance.' })
    expect(await screen.findByText(/Your bank is down for maintenance\./)).toBeInTheDocument()
  })

  it('says so, and never opens Plaid, when our server cannot start a link session', async () => {
    server.use(http.post('*/api/v1/link/token', () => HttpResponse.json({ error: { code: 'aggregator_unavailable', message: 'We couldn’t reach the bank-data provider.' } }, { status: 503 })))
    await startLinking()
    const dialog = await screen.findByRole('dialog', { name: PLAID_DIALOG_TITLE })
    expect(await screen.findByText('We couldn’t start a secure connection')).toBeInTheDocument()
    expect(dialog).toHaveTextContent('We couldn’t reach the bank-data provider. Nothing was linked.')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(plaid.open).not.toHaveBeenCalled()
  })

  it('explains a failed exchange, offers Try again, and links nothing', async () => {
    await startAndOpenPlaid()
    await succeed('not-a-valid-token') // the mock rejects it like the server rejects an expired public token
    const dialog = await screen.findByRole('dialog', { name: PLAID_DIALOG_TITLE })
    expect(await screen.findByText(/The link session expired/)).toBeInTheDocument()
    expect(dialog).toHaveTextContent('Nothing was linked.')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('tells the user a bank is already linked, with no Try again', async () => {
    const { user } = await startAndOpenPlaid()
    await succeed('public-sandbox-first')
    await user.click(await screen.findByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Link institution' }))
    await waitFor(() => expect(plaid.open).toHaveBeenCalledTimes(2))
    await succeed('public-sandbox-second')

    expect(await screen.findByRole('heading', { name: 'First Platypus Bank is already linked' })).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveTextContent('unlink it first')
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('reports a Plaid script that could not load instead of waiting forever', async () => {
    plaid.error = new Error('blocked by an extension')
    await startLinking()
    expect(await screen.findByRole('heading', { name: 'We couldn’t load Plaid' })).toBeInTheDocument()
    expect(plaid.open).not.toHaveBeenCalled()
    expect(count('/link/exchange')).toBe(0)
  })

  it('refuses to guess when Plaid does not say which bank or gives no token', async () => {
    await startAndOpenPlaid()
    await succeed('public-sandbox-abc', { institution: null, accounts: [], link_session_id: 's' })
    expect(await screen.findByText(/didn’t tell us which bank/)).toBeInTheDocument()
    expect(count('/link/exchange')).toBe(0)
  })

  it('refuses a missing public token', async () => {
    await startAndOpenPlaid()
    await succeed(null)
    expect(await screen.findByText(/didn’t tell us which bank/)).toBeInTheDocument()
    expect(count('/link/exchange')).toBe(0)
  })
})
