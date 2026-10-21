import { AlertDialog } from 'radix-ui'
import { useRef, useState } from 'react'
import { useAccounts, useUnlinkAccount } from '@/api/accounts'
import { errorMessage, isApiError } from '@/api/http'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { buttonClasses } from '@/components/ui/buttonClasses'
import { AccountMask } from './AccountMask'
import { type InstitutionGroup, accountTypeLabel } from './accountMeta'

export interface UnlinkInstitutionDialogProps {
  /**
   * The institution to unlink, rebuilt from the live account list on every render, so the list
   * shown (and a retry after a partial failure) only ever covers accounts that are still linked.
   * null keeps the dialog closed.
   */
  group: InstitutionGroup | null
  onClose: () => void
  onUnlinked: (institutionName: string) => void
}

/**
 * Destructive confirm (Radix AlertDialog: focus starts on Cancel, Esc cancels). The API unlinks
 * one account at a time, so an institution is unlinked by removing each of its accounts.
 */
export function UnlinkInstitutionDialog({ group, onClose, onUnlinked }: UnlinkInstitutionDialogProps) {
  const unlink = useUnlinkAccount()
  const accounts = useAccounts()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const openerRef = useRef<HTMLElement | null>(null)

  // A different institution (or none) is a fresh confirmation, without the previous one's error.
  const institutionId = group?.institutionId ?? null
  const [shownFor, setShownFor] = useState(institutionId)
  if (institutionId !== shownFor) {
    setShownFor(institutionId)
    setError(null)
  }

  const close = () => {
    setError(null)
    onClose()
  }

  const confirm = async () => {
    if (!group) return
    const { institutionName } = group
    setBusy(true)
    setError(null)
    try {
      let removed = 0
      for (const account of group.accounts) {
        try {
          await unlink.mutateAsync(account.id)
          removed += 1
        } catch (err) {
          // Already gone (an earlier attempt removed it, but the list didn't refresh): that's the goal, so keep going.
          if (!(isApiError(err) && err.code === 'not_found')) throw err
        }
      }
      // Every account was already gone, so no unlink refreshed the list. Refresh it so the card disappears.
      if (removed === 0) await accounts.refetch()
      setBusy(false)
      onClose()
      onUnlinked(institutionName)
    } catch (err) {
      setBusy(false)
      setError(err)
    }
  }

  return (
    <AlertDialog.Root
      open={group !== null}
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-40 bg-scrim" />
        {group ? (
          <AlertDialog.Content
            className="fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-xl border border-line bg-surface p-5 shadow-xl"
            // The dialog is controlled (no AlertDialog.Trigger), so Radix can't return focus on close by
            // itself (NFR-UI-001). Remember the opener here and hand focus back to it on close.
            onOpenAutoFocus={() => {
              openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
            }}
            onCloseAutoFocus={(event) => {
              const opener = openerRef.current
              // After a successful unlink the opener left with its card; the page focuses its confirmation instead.
              if (opener?.isConnected) {
                event.preventDefault()
                opener.focus()
              }
            }}
          >
            <AlertDialog.Title className="text-lg font-semibold text-ink">Unlink {group.institutionName}?</AlertDialog.Title>
            <AlertDialog.Description asChild>
              <div className="flex flex-col gap-3 text-sm text-ink-2">
                <p>
                  {group.accounts.length === 1 ? 'This account and its' : `These ${group.accounts.length} accounts and their`} imported data (balances,
                  transactions, and investments) will be removed from Aura Economics:
                </p>
                <ul className="flex flex-col gap-1 rounded-lg bg-surface-2 px-4 py-3">
                  {group.accounts.map((account) => (
                    <li key={account.id} className="text-ink">
                      {account.name} <AccountMask mask={account.mask} className="text-ink-2" />{' '}
                      <span className="text-ink-2">· {accountTypeLabel(account.type)}</span>
                    </li>
                  ))}
                </ul>
                <p>
                  Your actual bank accounts aren&rsquo;t affected. Nothing changes at {group.institutionName}, and you can link it again any time.
                </p>
              </div>
            </AlertDialog.Description>
            {error ? (
              <Alert tone="bad" title="Couldn’t unlink everything">
                {errorMessage(error)} Some accounts may still be linked. Try again.
              </Alert>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <AlertDialog.Cancel className={buttonClasses('secondary')} disabled={busy}>
                Cancel
              </AlertDialog.Cancel>
              <Button variant="danger" loading={busy} onClick={() => void confirm()}>
                Unlink {group.institutionName}
              </Button>
            </div>
          </AlertDialog.Content>
        ) : null}
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
