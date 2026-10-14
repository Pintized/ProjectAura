import { useCallback, useLayoutEffect, useRef } from 'react'

/**
 * WCAG 2.4.3 focus order: when a modal closes, focus goes back to whatever opened it.
 * Radix only does this for its own <Dialog.Trigger>. Our dialogs are often opened from plain
 * buttons, so we remember the last element focused OUTSIDE any dialog. That is the opener,
 * even when a field inside the dialog autofocuses before Radix's open hook runs.
 */
let lastFocusedOutside: HTMLElement | null = null
if (typeof document !== 'undefined') {
  document.addEventListener(
    'focusin',
    (event) => {
      const target = event.target
      if (target instanceof HTMLElement && !target.closest('[role="dialog"],[role="alertdialog"]')) lastFocusedOutside = target
    },
    true,
  )
}

/** Returns an `onCloseAutoFocus` handler for Radix Dialog/AlertDialog content. */
export function useReturnFocus(open: boolean): (event: Event) => void {
  const opener = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (open) opener.current = lastFocusedOutside
  }, [open])
  return useCallback((event: Event) => {
    const target = opener.current
    opener.current = null
    if (target?.isConnected) {
      event.preventDefault()
      target.focus()
    }
  }, [])
}
