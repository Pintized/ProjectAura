/* Test helpers: render the real app (or one component) with real providers against the MSW mock backend. */
import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { authApi } from '@/api/auth'
import { DEMO_EMAIL, DEMO_PASSWORD } from '@/api/mock/demo'
import { Providers } from '@/app/Providers'
import { createQueryClient } from '@/app/queryClient'
import { appRoutes } from '@/app/routes'

/** Render the full app at `path` using the production route table. */
export function renderApp(path = '/') {
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] })
  const queryClient = createQueryClient({ retry: false })
  const user = userEvent.setup()
  const utils = render(
    <Providers client={queryClient}>
      <RouterProvider router={router} />
    </Providers>,
  )
  return { ...utils, router, queryClient, user }
}

/**
 * Render a single component inside providers and a memory router.
 * `path` is the route pattern (e.g. "/accounts/:accountId") and `url` the initial URL.
 */
export function renderWithProviders(ui: ReactElement, { path = '/', url = path }: { path?: string; url?: string } = {}) {
  const router = createMemoryRouter([{ path, element: ui }, { path: '*', element: <p>Navigated away</p> }], { initialEntries: [url] })
  const queryClient = createQueryClient({ retry: false })
  const user = userEvent.setup()
  const utils = render(
    <Providers client={queryClient}>
      <RouterProvider router={router} />
    </Providers>,
  )
  return { ...utils, router, queryClient, user }
}

/** Start a mock session as the seeded demo user (fully onboarded, accounts linked, budgets set). */
export async function signInAsDemo() {
  return authApi.login({ email: DEMO_EMAIL, password: DEMO_PASSWORD })
}

/** Register and sign in a brand-new user (not onboarded, no accounts). */
export async function signInAsNewUser(overrides: Partial<{ displayName: string; email: string; password: string }> = {}) {
  return authApi.register({ displayName: 'Taylor Test', email: 'taylor@example.test', password: 'Password1234', ...overrides })
}
