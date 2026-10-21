import { act, screen, waitFor } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import type { Plaid, PlaidHandler, PlaidLinkOnExitMetadata, PlaidLinkOnSuccessMetadata, PlaidLinkOptions } from 'react-plaid-link'
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import { renderWithProviders, signInAsNewUser } from '@/test/utils'
import { PlaidLinkDialog } from './PlaidLinkDialog'

/**
 * Try again against the REAL react-plaid-link 5.0.0 hook (useLinkLauncher.test.tsx uses a stand-in), so the hook's
 * quirks are the library's own. Only what a test browser lacks is faked: jsdom never fetches Plaid's script, so the
 * test fires its load or error event, and window.Plaid.create records each handler instead of drawing Plaid's window.
 *
 * react-plaid-link caches the script for the whole page, and once it has loaded it stays loaded. So the script-error
 * test has to run first in this file, before any test loads the script.
 */
type FakeHandler = PlaidHandler & { config: PlaidLinkOptions; open: Mock<() => void>; destroy: Mock<() => void> }
let handlers: FakeHandler[] = []
const fakePlaid: Pick<Plaid, 'create'> = {
  create: (config) => {
    const handler: FakeHandler = { config, open: vi.fn(), exit: vi.fn(), destroy: vi.fn(), submit: vi.fn() }
    handlers.push(handler)
    return handler
  },
}

beforeEach(() => {
  handlers = []
  window.Plaid = fakePlaid as Plaid
})
afterEach(() => {
  delete (window as { Plaid?: Plaid }).Plaid
})

const plaidScript = () => document.querySelector<HTMLScriptElement>('script[src="https://cdn.plaid.com/link/v2/stable/link-initialize.js"]')
let scriptLoaded = false // mirrors react-plaid-link's page-wide script cache, which outlives each test
async function fireScript(event: 'load' | 'error') {
  const script = plaidScript()
  expect(script).not.toBeNull()
  await act(async () => {
    script!.dispatchEvent(new Event(event))
  })
  if (event === 'load') scriptLoaded = true
}

const BANK = { name: 'First Platypus Bank', institution_id: 'ins_mock_platypus' }
const METADATA: PlaidLinkOnSuccessMetadata = { institution: BANK, accounts: [], link_session_id: 'session-1' }
const EXIT_METADATA: PlaidLinkOnExitMetadata = { institution: BANK, status: null, link_session_id: 'session-1', request_id: 'request-1' }
const latest = () => handlers.at(-1)

async function openDialog() {
  await signInAsNewUser()
  return renderWithProviders(<PlaidLinkDialog open onOpenChange={vi.fn()} />)
}

/** Open the dialog and wait until Plaid's window would be open. */
async function startAndOpenPlaid() {
  const utils = await openDialog()
  if (!scriptLoaded) await fireScript('load')
  await waitFor(() => expect(latest()?.open).toHaveBeenCalledTimes(1))
  return { ...utils, handler: latest()! }
}

/** Click Try again: a new handler must be made with a new link token, and opened, and the old one destroyed. */
async function tryAgainReopensPlaid(user: UserEvent, previous: FakeHandler) {
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(latest()).not.toBe(previous))
  const next = latest()!
  expect(next.config.token).toMatch(/^link-sandbox-/)
  expect(next.config.token).not.toBe(previous.config.token)
  await waitFor(() => expect(next.open).toHaveBeenCalledTimes(1))
  expect(previous.destroy).toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument() // hidden again while Plaid is open
  return next
}

describe('PlaidLinkDialog with the real react-plaid-link hook', () => {
  it('loads Plaid’s script again on Try again after it failed to load, then opens Plaid (runs first: see above)', async () => {
    expect(scriptLoaded).toBe(false)
    const { user } = await openDialog()
    const failed = plaidScript()
    await fireScript('error')
    expect(await screen.findByRole('heading', { name: 'We couldn’t load Plaid' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(plaidScript()).not.toBeNull())
    expect(plaidScript()).not.toBe(failed) // a fresh <script>, not the failed one
    expect(handlers).toHaveLength(0)
    await fireScript('load')
    await waitFor(() => expect(latest()?.open).toHaveBeenCalledTimes(1))
    expect(latest()!.config.token).toMatch(/^link-sandbox-/)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens Plaid again with a fresh link token when Try again follows an error inside Plaid', async () => {
    const { user, handler } = await startAndOpenPlaid()
    await act(async () => {
      handler.config.onExit?.({ error_type: 'ITEM_ERROR', error_code: 'INVALID_CREDENTIALS', error_message: 'The credentials were wrong.', display_message: null }, EXIT_METADATA)
    })
    expect(await screen.findByText('The credentials were wrong. Nothing was linked.')).toBeInTheDocument()
    await tryAgainReopensPlaid(user, handler)
  })

  it('opens Plaid again with a fresh link token when Try again follows a failed exchange, and can then link', async () => {
    const { user, handler } = await startAndOpenPlaid()
    await act(async () => {
      handler.config.onSuccess('not-a-valid-token', METADATA) // the mock rejects it like the server rejects an expired public token
    })
    expect(await screen.findByText(/The link session expired/)).toBeInTheDocument()

    const next = await tryAgainReopensPlaid(user, handler)
    await act(async () => {
      next.config.onSuccess('public-sandbox-abc123', METADATA)
    })
    expect(await screen.findByRole('heading', { name: 'First Platypus Bank is linked' })).toBeInTheDocument()
  })
})
