import { useQueryClient } from '@tanstack/react-query'
import { AlertDialog } from 'radix-ui'
import { useState } from 'react'
import { useDeleteBudget } from '@/api/budgets'
import { errorMessage } from '@/api/http'
import { qk } from '@/api/keys'
import type { BudgetStatus } from '@/api/schemas'
import { categoryLabel } from '@/components/categoryMeta'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { isBudgetGone } from './budgetForm'

/**
 * Destructive confirm on Radix AlertDialog (NFR-UI-001): focus starts on the safe choice,
 * Esc cancels, and the dialog stays open with an error if the delete fails.
 */
export function DeleteBudgetDialog({
  budget,
  onClose,
  onDeleted,
}: {
  budget: BudgetStatus
  onClose: () => void
  /** `alreadyGone`: the budget had been deleted elsewhere, so there was nothing left to delete. */
  onDeleted: (alreadyGone: boolean) => void
}) {
  const remove = useDeleteBudget()
  const queryClient = useQueryClient()
  const [syncing, setSyncing] = useState(false)
  const busy = remove.isPending || syncing
  const label = categoryLabel(budget.category)

  const confirm = () =>
    remove.mutate(budget.id, {
      onSuccess: () => onDeleted(false),
      onError: (error) => {
        // Deleted in another tab or on another device: the user's goal is already met. Refresh the
        // list first (as a normal delete does), so the stale card is gone when this closes.
        if (!isBudgetGone(error)) return
        setSyncing(true)
        void queryClient.invalidateQueries({ queryKey: qk.budgetsAll }).then(() => onDeleted(true))
      },
    })

  return (
    <AlertDialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <AlertDialog.Portal>
        {/* Token-only scrim, as in profile's ConfirmDialog (the shared Dialog's is raw black; see report). */}
        <AlertDialog.Overlay className="fixed inset-0 z-40 bg-scrim" />
        <AlertDialog.Content className="fixed top-1/2 left-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-line bg-surface p-5 shadow-xl">
          <AlertDialog.Title className="text-lg font-semibold text-ink">Delete the {label} budget?</AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-sm text-ink-2">
            You’ll stop seeing progress and alerts for {label.toLowerCase()}. Your transactions and spending history aren’t affected, and you can
            create a new budget for this category any time.
          </AlertDialog.Description>
          {remove.isError && !syncing ? (
            <Alert tone="bad" title="We couldn’t delete this budget" className="mt-4">
              {errorMessage(remove.error)}
            </Alert>
          ) : null}
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button variant="secondary" disabled={busy}>
                Keep budget
              </Button>
            </AlertDialog.Cancel>
            {/* Not AlertDialog.Action: that closes immediately, and we stay open until the server confirms. */}
            <Button variant="danger" loading={busy} onClick={confirm}>
              Delete budget
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
