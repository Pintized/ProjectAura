import { createElement, lazy, type ReactNode, type RefObject, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { IS_MOCK } from '@/api/config'
import type { Account } from '@/api/schemas'

/**
 * Mock mode only, and loaded on demand: a static import would put the mock institutions and the
 * sandbox credentials into a real-backend (http) build. The literal env check lets the bundler drop
 * the import there (see main.tsx).
 */
const SandboxLinkDialog = import.meta.env.VITE_API_MODE !== 'http' && IS_MOCK ? lazy(() => import('./SandboxLinkDialog').then((m) => ({ default: m.SandboxLinkDialog }))) : null

/** Real Plaid Link, for the real backend. Also loaded on demand, so the Plaid library stays out of the main bundle. */
const PlaidLinkDialog = IS_MOCK ? null : lazy(() => import('./PlaidLinkDialog').then((m) => ({ default: m.PlaidLinkDialog })))

export interface LinkLauncher {
  /** Start linking an institution (UC-DASH-01 step 1). */
  open: () => void
  /** Render this once, anywhere on the page. */
  element: ReactNode
}

export interface LinkLauncherOptions {
  onLinked?: (accounts: Account[], institutionName: string) => void
  /**
   * Where focus goes when linking closes and the button that opened it is gone, e.g. an empty
   * state's "Link your first account" button that the new accounts replaced.
   */
  fallbackFocusRef?: RefObject<HTMLElement | null>
}

/**
 * The seam between "Link institution" buttons and whatever performs the link. In mock mode it
 * is the simulated Plaid Sandbox dialog; against the real backend it is the real Plaid Link
 * (PlaidLinkDialog). Pages only depend on `open()` and `element`, so swapping the
 * implementation never touches them.
 */
export function useLinkLauncher({ onLinked, fallbackFocusRef }: LinkLauncherOptions = {}): LinkLauncher {
  // Every open() starts a fresh session (new key), so no step or error state leaks between attempts.
  const [session, setSession] = useState({ id: 0, open: false })
  const openerRef = useRef<HTMLElement | null>(null)
  const open = useCallback(() => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setSession((s) => ({ id: s.id + 1, open: true }))
  }, [])
  const onOpenChange = useCallback((next: boolean) => setSession((s) => ({ ...s, open: next })), [])

  // The dialogs are controlled (no Radix Trigger), so Radix can't return focus on close by itself
  // (NFR-UI-001). Do it once the dialog and its focus trap are gone (hence the timeout): back to
  // the opener, or to the fallback if a successful link replaced the opener.
  const closed = session.id > 0 && !session.open
  useEffect(() => {
    if (!closed) return
    const timer = setTimeout(() => {
      const active = document.activeElement
      if (active && active !== document.body) return // focus already landed somewhere meaningful
      const opener = openerRef.current
      const target = opener?.isConnected ? opener : fallbackFocusRef?.current
      target?.focus()
    }, 0)
    return () => clearTimeout(timer)
  }, [closed, fallbackFocusRef])

  let element: ReactNode = null
  if (session.id > 0) {
    const Dialog = SandboxLinkDialog ?? PlaidLinkDialog
    element = Dialog ? createElement(Suspense, { key: session.id, fallback: null }, createElement(Dialog, { open: session.open, onOpenChange, onLinked })) : null
  }
  return { open, element }
}
