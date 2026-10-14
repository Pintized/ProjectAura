import { Trash2 } from 'lucide-react'
import { AlertDialog } from 'radix-ui'
import { useRef, useState } from 'react'
import { useChatHistory, useClearChat } from '@/api/assistant'
import { errorMessage } from '@/api/http'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'

/**
 * "Clear conversation" with a destructive confirm. The dialog root stays mounted even after the
 * history empties (and the trigger disappears), so focus can be handed back to the question box.
 */
export function ClearConversation({
  onCleared,
  focusAfterClear,
  disabled = false,
}: {
  onCleared: () => void
  focusAfterClear: () => void
  /** True while a question is in flight, so clearing can't drop it mid-send. */
  disabled?: boolean
}) {
  const history = useChatHistory()
  const clear = useClearChat()
  const [open, setOpen] = useState(false)
  const cleared = useRef(false)
  const hasHistory = (history.data?.length ?? 0) > 0

  function handleOpenChange(next: boolean) {
    if (clear.isPending) return
    if (next) {
      if (disabled) return
      clear.reset()
      cleared.current = false
    }
    setOpen(next)
  }

  function confirm() {
    clear.mutate(undefined, {
      onSuccess: () => {
        cleared.current = true
        setOpen(false)
        onCleared()
      },
    })
  }

  return (
    <AlertDialog.Root open={open} onOpenChange={handleOpenChange}>
      {hasHistory ? (
        <AlertDialog.Trigger asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Clear conversation"
            disabled={disabled}
            icon={<Trash2 aria-hidden className="size-4" />}
          >
            Clear
          </Button>
        </AlertDialog.Trigger>
      ) : null}
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-scrim" />
        <AlertDialog.Content
          onCloseAutoFocus={(event) => {
            // The trigger is gone once the history is empty, so send focus to the question box instead.
            if (!cleared.current) return
            event.preventDefault()
            focusAfterClear()
          }}
          className="fixed top-1/2 left-1/2 z-50 flex w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl border border-line bg-surface p-6 shadow-xl"
        >
          <div className="flex flex-col gap-2">
            <AlertDialog.Title className="text-lg font-semibold text-ink">Clear this conversation?</AlertDialog.Title>
            <AlertDialog.Description className="text-sm leading-6 text-ink-2">
              This permanently deletes your questions and the assistant’s answers. Your accounts, budgets, and other
              data aren’t affected.
            </AlertDialog.Description>
          </div>
          {clear.isError ? <Alert tone="bad">{errorMessage(clear.error)}</Alert> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button variant="secondary" disabled={clear.isPending}>
                Cancel
              </Button>
            </AlertDialog.Cancel>
            <Button variant="danger" loading={clear.isPending} onClick={confirm}>
              Clear conversation
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
