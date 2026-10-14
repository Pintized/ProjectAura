import { AlertDialog } from 'radix-ui'
import type { ReactElement, ReactNode, RefObject } from 'react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'

export interface ConfirmDialogProps {
  /** The button that opens the dialog. */
  trigger: ReactElement
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  description: ReactNode
  /** Extra detail and inputs, shown between the description and the buttons. */
  children?: ReactNode
  confirmLabel: string
  onConfirm: () => void
  pending?: boolean
  confirmDisabled?: boolean
  /** Shown in an announced error banner above the buttons. */
  error?: string
  errorTitle?: string
  /** Focus this on open instead of Radix's default (the Cancel button). */
  initialFocusRef?: RefObject<HTMLElement | null>
}

/**
 * Destructive confirmation on Radix AlertDialog (role="alertdialog", focus trap, Esc to cancel,
 * focus returned to the trigger). It can't be dismissed while the action is in flight.
 */
export function ConfirmDialog({
  trigger,
  open,
  onOpenChange,
  title,
  description,
  children,
  confirmLabel,
  onConfirm,
  pending = false,
  confirmDisabled = false,
  error,
  errorTitle,
  initialFocusRef,
}: ConfirmDialogProps) {
  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next)
      }}
    >
      <AlertDialog.Trigger asChild>{trigger}</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-40 bg-scrim" />
        <AlertDialog.Content
          onOpenAutoFocus={(event) => {
            if (!initialFocusRef?.current) return
            event.preventDefault()
            initialFocusRef.current.focus()
          }}
          onEscapeKeyDown={(event) => {
            if (pending) event.preventDefault()
          }}
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col overflow-y-auto rounded-xl border border-line bg-surface p-5 shadow-xl sm:p-6"
        >
          <AlertDialog.Title className="text-lg font-semibold text-ink">{title}</AlertDialog.Title>
          <AlertDialog.Description className="mt-1 text-sm text-ink-2">{description}</AlertDialog.Description>
          <form
            noValidate
            className="mt-4 flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (!confirmDisabled && !pending) onConfirm()
            }}
          >
            {children}
            {error ? (
              <Alert tone="bad" title={errorTitle}>
                {error}
              </Alert>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
              <AlertDialog.Cancel asChild>
                <Button variant="secondary" disabled={pending}>
                  Cancel
                </Button>
              </AlertDialog.Cancel>
              <Button type="submit" variant="danger" disabled={confirmDisabled} loading={pending}>
                {confirmLabel}
              </Button>
            </div>
          </form>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
