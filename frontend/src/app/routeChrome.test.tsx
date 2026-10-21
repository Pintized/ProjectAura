import { act, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, data, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderApp, signInAsDemo, signInAsNewUser } from '@/test/utils'
import { RouteError } from './RouteError'

/*
 * Route-level chrome (WCAG 2.4.2 Page Titled, NFR-UI-002 understandable navigation): every view
 * names itself in the tab title, and a client-side route change moves focus to the new page's
 * heading and scrolls to its top, the way a full page load would.
 */

let scrollTo: ReturnType<typeof vi.fn>
beforeEach(() => {
  // jsdom doesn't implement scrolling.
  scrollTo = vi.fn()
  vi.spyOn(window, 'scrollTo').mockImplementation(scrollTo as unknown as typeof window.scrollTo)
  document.title = 'Aura Economics'
})

const h1 = (name?: string | RegExp) => screen.findByRole('heading', { level: 1, ...(name ? { name } : {}) })

describe('document titles', () => {
  it.each([
    ['/login', 'Sign in · Aura Economics'],
    ['/register', 'Create account · Aura Economics'],
  ])('names the signed-out page %s', async (path, title) => {
    renderApp(path)
    await h1()
    await waitFor(() => expect(document.title).toBe(title))
  })

  it.each([
    ['/dashboard', 'Dashboard · Aura Economics'],
    ['/accounts', 'Accounts · Aura Economics'],
    ['/accounts/acc_missing', 'Account details · Aura Economics'],
    ['/transactions', 'Transactions · Aura Economics'],
    ['/budgets', 'Budgets · Aura Economics'],
    ['/insights', 'AI plan · Aura Economics'],
    ['/profile', 'Profile · Aura Economics'],
    ['/settings', 'Settings · Aura Economics'],
    ['/no-such-page', 'Page not found · Aura Economics'],
  ])('names the signed-in page %s', async (path, title) => {
    await signInAsDemo()
    renderApp(path)
    await h1()
    await waitFor(() => expect(document.title).toBe(title))
  })

  it('names the onboarding questionnaire', async () => {
    await signInAsNewUser()
    renderApp('/onboarding')
    await h1()
    await waitFor(() => expect(document.title).toBe('Get started · Aura Economics'))
  })

  it('updates the title on client-side navigation', async () => {
    await signInAsDemo()
    const { user } = renderApp('/dashboard')
    await h1()
    await waitFor(() => expect(document.title).toBe('Dashboard · Aura Economics'))
    await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Transactions' }))
    await h1('Transactions')
    await waitFor(() => expect(document.title).toBe('Transactions · Aura Economics'))
  })

  it('names the route error screens', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    function Boom(): never {
      throw new Error('render failed')
    }
    const router = createMemoryRouter(
      [
        {
          errorElement: <RouteError />,
          children: [
            { path: '/broken', element: <Boom /> },
            {
              path: '/gone',
              loader: () => {
                throw data(null, { status: 404 })
              },
              element: <p>never</p>,
            },
          ],
        },
      ],
      { initialEntries: ['/broken'] },
    )
    render(<RouterProvider router={router} />)
    await h1('Something went wrong')
    await waitFor(() => expect(document.title).toBe('Something went wrong · Aura Economics'))

    await act(() => router.navigate('/gone'))
    const heading = await h1('Page not found')
    await waitFor(() => expect(document.title).toBe('Page not found · Aura Economics'))
    // Reached by navigating, and the previous view (and its focus) is gone: start at the heading.
    await waitFor(() => expect(heading).toHaveFocus())
  })
})

describe('focus and scroll on route change', () => {
  it('leaves focus alone on first load, so the skip link is still the first Tab stop', async () => {
    await signInAsDemo()
    const { user } = renderApp('/') // includes the index redirect to /dashboard
    await h1()
    expect(document.body).toHaveFocus()
    await user.tab()
    const skip = screen.getByRole('link', { name: 'Skip to main content' })
    expect(skip).toHaveFocus()
    expect(skip).toHaveAttribute('href', '#main')
    expect(document.getElementById('main')).toHaveAttribute('tabindex', '-1')
  })

  it('moves focus to the new page heading and scrolls to the top after a sidebar link', async () => {
    await signInAsDemo()
    const { user } = renderApp('/dashboard')
    await h1()
    scrollTo.mockClear()
    await user.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Budgets' }))
    const heading = await h1('Budgets')
    await waitFor(() => expect(heading).toHaveFocus())
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0)
  })

  it('moves focus to the new page heading after a mobile drawer link, instead of back to the menu button', async () => {
    await signInAsDemo()
    const { user } = renderApp('/dashboard')
    await h1()
    await user.click(screen.getByRole('button', { name: 'Open navigation' }))
    const drawer = await screen.findByRole('dialog', { name: 'Navigation' })
    await user.click(within(drawer).getByRole('link', { name: 'Accounts' }))
    const heading = await h1('Accounts')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Navigation' })).not.toBeInTheDocument())
    await waitFor(() => expect(heading).toHaveFocus())
    // Radix returns focus to the opener on a timer after the drawer closes; it must not win.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(heading).toHaveFocus()
  })

  it('still returns focus to the menu button when the drawer link is for the page already shown', async () => {
    await signInAsDemo()
    const { user } = renderApp('/dashboard')
    await h1()
    const opener = screen.getByRole('button', { name: 'Open navigation' })
    await user.click(opener)
    const drawer = await screen.findByRole('dialog', { name: 'Navigation' })
    await user.click(within(drawer).getByRole('link', { name: 'Dashboard' }))
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('moves focus to the next page heading after signing in', async () => {
    const { user } = renderApp('/login')
    await h1('Welcome back')
    await user.click(await screen.findByRole('button', { name: 'Use the demo account' }))
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    const heading = await screen.findByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })
    await waitFor(() => expect(heading).toHaveFocus())
  })

  it('keeps the scroll position when only the query string changes (filters), and restores it on Back', async () => {
    await signInAsDemo()
    const { router } = renderApp('/transactions')
    await h1('Transactions')
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 640 })
    try {
      scrollTo.mockClear()
      await act(() => router.navigate('/transactions?q=coffee', { replace: true }))
      expect(scrollTo).not.toHaveBeenCalledWith(0, 0)

      await act(() => router.navigate('/budgets'))
      await h1('Budgets')
      expect(scrollTo).toHaveBeenLastCalledWith(0, 0)

      Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 })
      await act(() => router.navigate(-1))
      await h1('Transactions')
      expect(scrollTo).toHaveBeenLastCalledWith(0, 640)
    } finally {
      Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 })
    }
  })
})
