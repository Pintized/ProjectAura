import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'

/**
 * Shown by "Link institution" when the app talks to the real backend (VITE_API_MODE=http)
 * before real Plaid Link is wired up.
 *
 * TODO(UC-DASH-01, INT-001): replace this with react-plaid-link once the backend's
 * POST /link/token endpoint is live. The steps, using the existing hooks in src/api/accounts.ts:
 *   1. const { linkToken } = await createLinkToken.mutateAsync()          // useCreateLinkToken()
 *   2. open Plaid Link: usePlaidLink({ token: linkToken, onSuccess, onExit }) then open()
 *   3. onSuccess(public_token, metadata) => {
 *   4.   exchange.mutate({                                                 // useExchangePublicToken()
 *          publicToken: public_token,
 *          institutionId: metadata.institution.institution_id,
 *          institutionName: metadata.institution.name,
 *        })
 *      }
 *   5. onExit(error) => show "Linking failed" with Try again (UC-DASH-01 alt 3a); nothing is linked.
 * Plaid collects the bank credentials in its own window, so they never touch this code (Scope NFR1, R-02).
 * Keep the open()/element contract of useLinkLauncher so pages don't change.
 */
export function PlaidLinkUnavailable({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Bank linking is coming soon"
      footer={<Button onClick={() => onOpenChange(false)}>Close</Button>}
    >
      <div className="flex flex-col gap-3 text-sm text-ink-2">
        <p>
          Real bank linking runs through Plaid, the service that handles the bank sign-in so Aura Economics never sees your password. It will be switched on
          once the Aura Economics server can start a secure Plaid session.
        </p>
        <p>Until then, you can try linking in demo mode, which uses Plaid&rsquo;s test banks and fabricated data.</p>
      </div>
    </Dialog>
  )
}
