import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import { server } from '@/api/mock/node'
import { renderApp, signInAsDemo } from '@/test/utils'

const SIGN_OUT_FAILED = 'We couldn’t sign you out. Check your connection and try again.'

async function openApp(path = '/budgets') {
  await signInAsDemo()
  const app = renderApp(path)
  await screen.findByRole('navigation', { name: 'Main' })
  return app
}

async function openUserMenu(user: ReturnType<typeof renderApp>['user']) {
  const trigger = screen.getByRole('button', { name: /^Account menu for/ })
  trigger.focus()
  await user.keyboard('{Enter}')
  return screen.findByRole('menu')
}

describe('AppShell navigation', () => {
  it('marks the current page with weight and an accent bar, not color alone (WCAG 1.4.1)', async () => {
    await openApp('/budgets')
    const nav = screen.getByRole('navigation', { name: 'Main' })
    const current = within(nav).getByRole('link', { name: 'Budgets' })
    expect(current).toHaveAttribute('aria-current', 'page')
    // The bar is a border on ::before, so it also survives forced-colors mode.
    expect(current).toHaveClass('font-semibold', 'before:absolute', 'before:border-l-[3px]', 'before:border-accent')
    for (const name of ['Dashboard', 'Accounts', 'Settings']) {
      const other = within(nav).getByRole('link', { name })
      expect(other).not.toHaveAttribute('aria-current')
      expect(other).not.toHaveClass('font-semibold')
      expect(other.className).not.toMatch(/\bbefore:border-accent\b/)
    }
  })
})

describe('AppShell user menu', () => {
  it('keeps the shared focus ring on its items (WCAG 2.4.7)', async () => {
    const { user } = await openApp()
    const menu = await openUserMenu(user)
    const items = within(menu).getAllByRole('menuitem')
    expect(items.map((i) => i.textContent?.trim())).toEqual(['Profile', 'Sign out'])
    // Keyboard focus really is on an item, and nothing strips the global :focus-visible outline.
    await waitFor(() => expect(items[0]).toHaveFocus())
    for (const item of items) expect(item).not.toHaveClass('outline-none')
  })

  it('moves focus to the Profile page heading, not back to the menu button', async () => {
    const { user, router } = await openApp()
    // Grab the trigger first: while the menu is open, Radix hides the rest of the page from the a11y tree.
    const trigger = screen.getByRole('button', { name: /^Account menu for/ })
    const menu = await openUserMenu(user)
    const triggerFocus = vi.spyOn(trigger, 'focus')
    await user.click(within(menu).getByRole('menuitem', { name: 'Profile' }))
    const heading = await screen.findByRole('heading', { level: 1, name: 'Profile' })
    expect(router.state.location.pathname).toBe('/profile')
    await waitFor(() => expect(heading).toHaveFocus())
    // Radix returns focus to the trigger on a timer after the menu closes unless onCloseAutoFocus is
    // prevented. Asserting the call itself (not just final focus) keeps this deterministic in jsdom.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(triggerFocus).not.toHaveBeenCalled()
    expect(heading).toHaveFocus()
  })

  it('signs out and lands on the sign-in page', async () => {
    const { user, router } = await openApp()
    const menu = await openUserMenu(user)
    await user.click(within(menu).getByRole('menuitem', { name: 'Sign out' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Welcome back' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
  })

  it('treats a 401 from sign-out as already signed out', async () => {
    server.use(http.post('*/api/v1/auth/logout', () => HttpResponse.json({ error: { code: 'unauthorized', message: 'Sign in to continue.' } }, { status: 401 })))
    const { user, router } = await openApp()
    const menu = await openUserMenu(user)
    await user.click(within(menu).getByRole('menuitem', { name: 'Sign out' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Welcome back' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
  })

  it('explains a failed sign-out in an alert outside the closed menu, and stays signed in', async () => {
    server.use(http.post('*/api/v1/auth/logout', () => HttpResponse.error()))
    const { user, router } = await openApp()
    const menu = await openUserMenu(user)
    await user.click(within(menu).getByRole('menuitem', { name: 'Sign out' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(SIGN_OUT_FAILED)
    // The menu closes on select, so an error rendered inside it would never be seen.
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(alert.closest('[role="menu"]')).toBeNull()
    expect(router.state.location.pathname).toBe('/budgets')
    expect(screen.getByRole('heading', { level: 1, name: 'Budgets' })).toBeInTheDocument()

    await user.click(within(alert).getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText(SIGN_OUT_FAILED)).not.toBeInTheDocument()
    // Focus goes back to the account menu button rather than dropping to <body>.
    expect(screen.getByRole('button', { name: /^Account menu for/ })).toHaveFocus()
  })
})
