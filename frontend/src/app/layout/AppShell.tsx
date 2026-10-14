import { LogOut, Menu, MessageCircle, ShieldCheck, UserRound, X } from 'lucide-react'
import { Dialog as RadixDialog, DropdownMenu } from 'radix-ui'
import { type RefObject, Suspense, useCallback, useMemo, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { useLogout, useMe } from '@/api/auth'
import { IS_MOCK } from '@/api/config'
import { isUnauthorized } from '@/api/session'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { PageLoader } from '@/components/ui/Feedback'
import AssistantPanel from '@/features/assistant/AssistantPanel'
import { cn } from '@/lib/cn'
import { READ_ONLY_NOTICE } from '@/lib/constants'
import { useReturnFocus } from '@/lib/useReturnFocus'
import { AssistantContext } from './assistantContext'
import { Logo } from './Logo'
import { type NavItem, PRIMARY_NAV, SECONDARY_NAV } from './nav'

/**
 * Called with the link's target, so the drawer can tell a real route change from a click on the
 * current page. `null` for a modified click (new tab or window), which leaves this page as it is.
 */
type OnNavigate = (to: string | null) => void

function NavList({ items, onNavigate }: { items: NavItem[]; onNavigate?: OnNavigate }) {
  return (
    <ul className="flex flex-col gap-1">
      {items.map(({ to, label, Icon }) => (
        <li key={to}>
          <NavLink
            to={to}
            onClick={(event) => onNavigate?.(event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ? null : to)}
            className={({ isActive }) =>
              cn(
                'relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors',
                // The current page is never color alone (WCAG 1.4.1): bolder text plus a 3 px accent bar.
                // The bar is a border, not a fill, so it also shows in forced-colors mode.
                isActive
                  ? 'bg-accent-soft font-semibold text-accent before:absolute before:inset-y-1.5 before:left-0 before:rounded-full before:border-l-[3px] before:border-accent'
                  : 'font-medium text-ink-2 hover:bg-surface-2 hover:text-ink',
              )
            }
          >
            <Icon aria-hidden className="size-4.5" />
            {label}
          </NavLink>
        </li>
      ))}
    </ul>
  )
}

function SidebarContent({ onNavigate }: { onNavigate?: OnNavigate }) {
  return (
    <div className="flex h-full flex-col gap-6 p-4">
      <div className="px-2 pt-1">
        <Logo />
      </div>
      <nav aria-label="Main" className="flex flex-1 flex-col gap-6">
        <NavList items={PRIMARY_NAV} onNavigate={onNavigate} />
        <div className="border-t border-line pt-4">
          <NavList items={SECONDARY_NAV} onNavigate={onNavigate} />
        </div>
      </nav>
      <p className="flex items-start gap-2 rounded-lg bg-surface-2 p-3 text-xs text-ink-2">
        <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
        {READ_ONLY_NOTICE}
      </p>
    </div>
  )
}

const menuItemClass = 'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm text-ink data-[highlighted]:bg-surface-2'

/** `onSignOutFailed(true)` reports a failed sign-out; the shell shows it, since the menu has closed. */
function UserMenu({ onSignOutFailed, triggerRef }: { onSignOutFailed: (failed: boolean) => void; triggerRef: RefObject<HTMLButtonElement | null> }) {
  const me = useMe()
  const logout = useLogout()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  // Set when an item changes the page, so the closing menu doesn't pull focus back to its button
  // and the route change can move it to the new page's heading.
  const navigated = useRef(false)
  const name = me.data?.displayName ?? 'Account'

  const signOut = () => {
    onSignOutFailed(false)
    // useLogout ends the local session on success, or on a 401 (already signed out on the server).
    // Any other failure leaves the user signed in, so say so instead of pretending it worked.
    logout.mutate(undefined, {
      onSuccess: () => navigate('/login', { replace: true }),
      onError: (error) => {
        if (isUnauthorized(error)) navigate('/login', { replace: true })
        else onSignOutFailed(true)
      },
    })
  }

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger ref={triggerRef} className="inline-flex h-9 items-center gap-2 rounded-lg px-2 text-sm text-ink hover:bg-surface-2" aria-label={`Account menu for ${name}`}>
        <span aria-hidden className="flex size-7 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent">
          {name.slice(0, 1).toUpperCase()}
        </span>
        <span className="hidden max-w-32 truncate sm:inline">{name}</span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          onCloseAutoFocus={(event) => {
            if (!navigated.current) return
            navigated.current = false
            event.preventDefault()
          }}
          className="z-50 min-w-48 rounded-lg border border-line bg-surface p-1 shadow-lg"
        >
          <DropdownMenu.Label className="px-2 py-1.5 text-xs text-ink-3">{me.data?.email}</DropdownMenu.Label>
          {/* Items keep the global :focus-visible ring (WCAG 2.4.7); the highlight fill alone is ~1.1:1. */}
          <DropdownMenu.Item
            onSelect={() => {
              navigated.current = pathname !== '/profile'
              navigate('/profile')
            }}
            className={menuItemClass}
          >
            <UserRound aria-hidden className="size-4" /> Profile
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-line" />
          <DropdownMenu.Item onSelect={signOut} className={menuItemClass}>
            <LogOut aria-hidden className="size-4" /> Sign out
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

export function AppShell() {
  const [navOpen, setNavOpen] = useState(false)
  const navReturnFocus = useReturnFocus(navOpen)
  const { pathname } = useLocation()
  // True when the drawer closed because one of its links changed the page. Focus then goes to the
  // new page's heading (useRouteFocus), not back to the "Open navigation" button.
  const drawerNavigated = useRef(false)
  // The failed-sign-out alert belongs to the page it happened on: it goes away when the user moves on.
  const [signOutFailedAt, setSignOutFailedAt] = useState<string | null>(null)
  const signOutFailed = signOutFailedAt === pathname
  const menuTriggerRef = useRef<HTMLButtonElement>(null)
  const [assistant, setAssistant] = useState<{ open: boolean; prefill?: string }>({ open: false })
  const openAssistant = useCallback((prefill?: string) => setAssistant({ open: true, prefill }), [])
  const controls = useMemo(() => ({ openAssistant }), [openAssistant])

  return (
    <AssistantContext.Provider value={controls}>
      <a href="#main" className="sr-only z-50 rounded-lg bg-surface px-4 py-2 text-ink focus:not-sr-only focus:fixed focus:top-3 focus:left-3">
        Skip to main content
      </a>
      <div className="min-h-dvh lg:grid lg:grid-cols-[16rem_1fr]">
        <aside className="no-print sticky top-0 hidden h-dvh border-r border-line bg-surface lg:block">
          <SidebarContent />
        </aside>

        {/* Mobile navigation drawer */}
        <RadixDialog.Root open={navOpen} onOpenChange={setNavOpen}>
          <RadixDialog.Portal>
            <RadixDialog.Overlay className="fixed inset-0 z-40 bg-scrim lg:hidden" />
            <RadixDialog.Content
              aria-describedby={undefined}
              onCloseAutoFocus={(event) => {
                if (drawerNavigated.current) {
                  drawerNavigated.current = false
                  event.preventDefault()
                } else {
                  navReturnFocus(event)
                }
              }}
              className="fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] border-r border-line bg-surface lg:hidden"
            >
              <RadixDialog.Title className="sr-only">Navigation</RadixDialog.Title>
              <RadixDialog.Close className="absolute top-4 right-4 rounded-md p-1 text-ink-2 hover:bg-surface-2" aria-label="Close navigation">
                <X aria-hidden className="size-5" />
              </RadixDialog.Close>
              <SidebarContent
                onNavigate={(to) => {
                  drawerNavigated.current = to !== null && to !== pathname
                  setNavOpen(false)
                }}
              />
            </RadixDialog.Content>
          </RadixDialog.Portal>
        </RadixDialog.Root>

        <div className="flex min-w-0 flex-col">
          <header className="no-print sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-line bg-canvas/90 px-4 backdrop-blur sm:px-6">
            <button type="button" onClick={() => setNavOpen(true)} className="rounded-md p-2 text-ink-2 hover:bg-surface-2 lg:hidden" aria-label="Open navigation">
              <Menu aria-hidden className="size-5" />
            </button>
            <div className="lg:hidden">
              <Logo compact />
            </div>
            <div className="ml-auto flex items-center gap-2">
              {IS_MOCK ? (
                <Badge tone="info" className="hidden sm:inline-flex">
                  Demo data
                </Badge>
              ) : null}
              <Button variant="secondary" size="sm" icon={<MessageCircle aria-hidden className="size-4" />} onClick={() => openAssistant()}>
                Ask AI
              </Button>
              <UserMenu triggerRef={menuTriggerRef} onSignOutFailed={(failed) => setSignOutFailedAt(failed ? pathname : null)} />
            </div>
          </header>
          {/* Outside the account menu, which has already closed by the time sign-out fails. */}
          {signOutFailed ? (
            <div className="no-print mx-auto w-full max-w-6xl px-4 pt-4 sm:px-6">
              <Alert
                tone="bad"
                action={
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setSignOutFailedAt(null)
                      // Dismiss removes the focused button; hand focus back to where sign-out started (WCAG 2.4.3).
                      menuTriggerRef.current?.focus()
                    }}
                  >
                    Dismiss
                  </Button>
                }
              >
                We couldn’t sign you out. Check your connection and try again.
              </Alert>
            </div>
          ) : null}
          <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 outline-none sm:px-6 lg:py-8">
            <Suspense fallback={<PageLoader />}>
              <Outlet />
            </Suspense>
          </main>
        </div>
      </div>
      <AssistantPanel open={assistant.open} prefill={assistant.prefill} onOpenChange={(open) => setAssistant((s) => ({ ...s, open }))} />
    </AssistantContext.Provider>
  )
}
