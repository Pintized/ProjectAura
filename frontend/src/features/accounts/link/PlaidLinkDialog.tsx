import { useCallback, useEffect, useRef, useState } from 'react'
import { type PlaidLinkOnExit, type PlaidLinkOnSuccess, usePlaidLink } from 'react-plaid-link'
import { useCreateLinkToken, useExchangePublicToken } from '@/api/accounts'
import { errorMessage, isApiError } from '@/api/http'
import type { Account } from '@/api/schemas'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Spinner } from '@/components/ui/Feedback'
import { LinkSuccess, StepActions, StepHeading } from './linkParts'

export const PLAID_DIALOG_TITLE = 'Connect your bank'

/** How long to wait after our dialog hides before opening Plaid, so focus returns to the page first and Plaid's window keeps it. */
const OPEN_PLAID_DELAY_MS = 100

type Phase =
  | { name: 'connecting' } // asking our server for a link token, then loading Plaid
  | { name: 'plaid' } // Plaid's own window is open (our dialog is hidden so its focus trap can't fight Plaid's)
  | { name: 'linking'; institutionName: string } // exchanging the public token
  | { name: 'done'; institutionName: string; accounts: Account[] }
  | { name: 'failed'; title: string; message: string; canRetry: boolean }

export interface PlaidLinkDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onLinked?: (accounts: Account[], institutionName: string) => void
}

/**
 * Real Plaid Link (UC-DASH-01, INT-001), used when the app talks to the real backend:
 *   1. get a short-lived link token from our server, 2. open Plaid Link with it (the user picks a
 *   bank and signs in INSIDE Plaid's window), 3. send the resulting public token to our server,
 *   which exchanges it, stores the access token, and imports the accounts.
 *
 * NFR1 / R-02: bank credentials never touch this code. Only the public token and the
 * institution's id and name are sent to our API.
 */
export function PlaidLinkDialog({ open, onOpenChange, onLinked }: PlaidLinkDialogProps) {
  const linkToken = useCreateLinkToken()
  const exchange = useExchangePublicToken()
  const [phase, setPhase] = useState<Phase>({ name: 'connecting' })
  const phaseRef = useRef(phase)
  useEffect(() => {
    phaseRef.current = phase // callbacks from Plaid read the latest phase without being recreated
  }, [phase])
  const { mutate: createLinkToken, reset: resetLinkToken } = linkToken
  const { mutate: exchangePublicToken, reset: resetExchange } = exchange
  const started = useRef(false)
  // Each attempt (the first, then every Try again) gets its own PlaidAttempt, and with it a fresh Plaid handler.
  const [attempt, setAttempt] = useState(0)

  // Step 1: as soon as the dialog opens, ask our server for a link token.
  useEffect(() => {
    if (!open || started.current) return
    started.current = true
    createLinkToken()
  }, [open, createLinkToken])

  // Step 3: Plaid hands back a public token. Exchange it through our server.
  const onSuccess = useCallback<PlaidLinkOnSuccess>(
    (publicToken, metadata) => {
      const institution = metadata.institution
      if (!publicToken || !institution) {
        setPhase({ name: 'failed', title: 'Linking didn’t finish', message: 'Plaid didn’t tell us which bank you connected. Nothing was linked.', canRetry: true })
        return
      }
      setPhase({ name: 'linking', institutionName: institution.name })
      exchangePublicToken(
        { publicToken, institutionId: institution.institution_id, institutionName: institution.name },
        {
          onSuccess: ({ accounts }) => {
            setPhase({ name: 'done', institutionName: institution.name, accounts })
            onLinked?.(accounts, institution.name)
          },
          onError: (error) => {
            const alreadyLinked = isApiError(error) && error.code === 'already_linked'
            setPhase({
              name: 'failed',
              title: alreadyLinked ? `${institution.name} is already linked` : 'Linking didn’t finish',
              message: alreadyLinked
                ? `${errorMessage(error)} Its accounts are already on your Accounts page. To reconnect it, unlink it first and then link it again.`
                : `${errorMessage(error)} Nothing was linked.`,
              canRetry: !alreadyLinked,
            })
          },
        },
      )
    },
    [exchangePublicToken, onLinked],
  )

  // UC-DASH-01 alt 3a: leaving Plaid with an error shows "Linking failed" and a way to retry. Simply closing it just closes.
  const onExit = useCallback<PlaidLinkOnExit>(
    (error) => {
      if (phaseRef.current.name !== 'plaid') return
      if (error) {
        setPhase({ name: 'failed', title: 'Linking failed', message: `${error.display_message ?? error.error_message} Nothing was linked.`, canRetry: true })
      } else {
        onOpenChange(false)
      }
    },
    [onOpenChange],
  )

  // Plaid is ready: hide our dialog, then (in PlaidAttempt) open Plaid's window.
  const onReady = useCallback(() => setPhase((current) => (current.name === 'connecting' ? { name: 'plaid' } : current)), [])
  const showingPlaid = phase.name === 'plaid'

  // The Plaid script didn't load (offline, or blocked by an extension): show that instead of waiting forever.
  const onScriptError = useCallback(
    () =>
      setPhase((current) =>
        current.name === 'connecting'
          ? { name: 'failed', title: 'We couldn’t load Plaid', message: 'Check your connection, or turn off any extension that blocks scripts, then try again. Nothing was linked.', canRetry: true }
          : current,
      ),
    [],
  )

  // Every retry starts over with a fresh link token and a fresh PlaidAttempt (new key).
  const retry = () => {
    resetExchange()
    resetLinkToken()
    setAttempt((n) => n + 1)
    setPhase({ name: 'connecting' })
    createLinkToken()
  }

  let body
  if (linkToken.isError) {
    body = (
      <div className="flex flex-col gap-4">
        <Alert tone="bad" title="We couldn’t start a secure connection">
          {errorMessage(linkToken.error)} Nothing was linked.
        </Alert>
        <StepActions>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button onClick={retry}>Try again</Button>
        </StepActions>
      </div>
    )
  } else if (phase.name === 'failed') {
    body = (
      <div className="flex flex-col gap-4">
        <StepHeading>{phase.title}</StepHeading>
        <Alert tone="bad">{phase.message}</Alert>
        <StepActions>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          {phase.canRetry ? <Button onClick={retry}>Try again</Button> : null}
        </StepActions>
      </div>
    )
  } else if (phase.name === 'done') {
    body = <LinkSuccess institutionName={phase.institutionName} accounts={phase.accounts} onDone={() => onOpenChange(false)} />
  } else if (phase.name === 'linking') {
    body = (
      <div className="flex flex-col items-center gap-2 py-8 text-center">
        <Spinner label="Granting read-only access" />
        <p className="max-w-sm text-sm text-ink-2">Importing balances and transactions from {phase.institutionName}. This usually takes a few seconds.</p>
      </div>
    )
  } else {
    body = (
      <div className="flex justify-center py-8">
        <Spinner label="Connecting securely" />
      </div>
    )
  }

  return (
    <>
      {/* Only mounted while Plaid is needed. Unmounting destroys the handler, and after a failed script load it lets the next attempt load the script again. */}
      {open && (phase.name === 'connecting' || showingPlaid) ? (
        <PlaidAttempt
          key={attempt}
          token={linkToken.data?.linkToken ?? null}
          show={showingPlaid}
          onReady={onReady}
          onScriptError={onScriptError}
          onSuccess={onSuccess}
          onExit={onExit}
        />
      ) : null}
      <Dialog
        // Hidden while Plaid's own window is open: a modal focus trap would otherwise steal focus from Plaid's iframe.
        open={open && !showingPlaid}
        onOpenChange={(next) => {
          // Don't abandon an exchange midway; the result is about to arrive.
          if (!next && phase.name === 'linking') return
          onOpenChange(next)
        }}
        title={PLAID_DIALOG_TITLE}
        description="Plaid securely connects your bank to Aura Economics. Aura Economics never sees your bank password and only gets read-only access."
        hideClose={phase.name === 'linking'}
      >
        {body}
      </Dialog>
    </>
  )
}

interface PlaidAttemptProps {
  token: string | null
  /** Our dialog is hidden: open Plaid's window. */
  show: boolean
  onReady: () => void
  onScriptError: () => void
  onSuccess: PlaidLinkOnSuccess
  onExit: PlaidLinkOnExit
}

/**
 * One attempt's Plaid Link handler. Renders nothing; Plaid draws its own window.
 *
 * It is remounted for every attempt because react-plaid-link 5 never resets a hook: once a handler exists, `ready`
 * stays true (even after the token goes back to null), so a reused hook would never say the next token's handler is
 * ready. And a script that failed to load stays failed until every hook using it has unmounted.
 */
function PlaidAttempt({ token, show, onReady, onScriptError, onSuccess, onExit }: PlaidAttemptProps) {
  const { open, ready, error } = usePlaidLink({ token, onSuccess, onExit })
  useEffect(() => {
    if (ready) onReady()
  }, [ready, onReady])
  useEffect(() => {
    if (error) onScriptError()
  }, [error, onScriptError])
  useEffect(() => {
    if (!show) return
    const timer = setTimeout(open, OPEN_PLAID_DELAY_MS)
    return () => clearTimeout(timer)
  }, [show, open])
  return null
}
