import { screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { authApi } from '@/api/auth'
import { insightsApi } from '@/api/insights'
import { qk } from '@/api/keys'
import { profileApi } from '@/api/profile'
import { renderApp, signInAsDemo, signInAsNewUser } from '@/test/utils'
import { safeNext } from '@/lib/safeNext'

describe('routing & auth guards', () => {
  it('sends signed-out users to login, remembering where they were going', async () => {
    const { router } = renderApp('/budgets')
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toBe('?next=%2Fbudgets')
  })

  it('signs in with the demo account and lands on the requested page', async () => {
    const { user, router } = renderApp('/login?next=%2Fbudgets')
    await user.click(await screen.findByRole('button', { name: 'Use the demo account' }))
    // The demo credentials load on demand (they live with the mock backend).
    await waitFor(() => expect(screen.getByLabelText('Password')).not.toHaveValue(''))
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('navigation', { name: 'Main' })
    expect(router.state.location.pathname).toBe('/budgets')
  })

  it('shows a clear error for wrong credentials', async () => {
    const { user } = renderApp('/login')
    await user.type(await screen.findByLabelText('Email'), 'demo@auraeconomics.test')
    await user.type(screen.getByLabelText('Password'), 'not-the-password1')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText('Email or password is incorrect.')).toBeInTheDocument()
  })

  it('routes users who have not finished onboarding to the questionnaire', async () => {
    await signInAsNewUser()
    const { router } = renderApp('/dashboard')
    await screen.findByRole('heading', { level: 1 })
    expect(router.state.location.pathname).toBe('/onboarding')
  })

  it('bounces signed-in users away from /login', async () => {
    await signInAsDemo()
    const { router } = renderApp('/login')
    await screen.findByRole('navigation', { name: 'Main' })
    expect(router.state.location.pathname).toBe('/dashboard')
  })

  it('validates registration input before calling the server', async () => {
    const { user } = renderApp('/register')
    await user.click(await screen.findByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('Enter your name')).toBeInTheDocument()
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument()
  })

  it('underlines the inline links between sign-in and registration, not only on hover', async () => {
    const { user } = renderApp('/login')
    const toRegister = await screen.findByRole('link', { name: 'Create an account' })
    expect(toRegister).toHaveClass('underline')
    await user.click(toRegister)
    expect(await screen.findByRole('link', { name: 'Sign in' })).toHaveClass('underline')
  })
})

describe('session expiry (API_CONTRACT §1.6)', () => {
  it('sends the user to sign in when a change fails with 401, instead of a Try again that can never work', async () => {
    await signInAsDemo()
    const { user, router } = renderApp('/insights')
    const generate = await screen.findByRole('button', { name: 'Generate my plan' })
    await authApi.logout() // the session ends on the server, e.g. an inactivity timeout

    await user.click(generate)

    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toBe('?next=%2Finsights')
  })
})

describe('a shared browser: the next user never sees the previous user’s data', () => {
  it('drops an AI plan that finishes after the first user signed out and the next one signed in', async () => {
    // User B: onboarded, no plan of their own.
    await signInAsNewUser({ email: 'bea@example.test' })
    await profileApi.update({ riskTolerance: 'moderate', goals: ['emergency_fund'], onboardingComplete: true })
    await authApi.logout()
    await signInAsDemo()

    // A's plan is built on the server right away (A's session), but its answer arrives late.
    let deliver = () => {}
    const delivered = new Promise<void>((resolve) => {
      deliver = resolve
    })
    const built = vi.fn()
    const realGenerate = insightsApi.generatePlan
    vi.spyOn(insightsApi, 'generatePlan').mockImplementation(async () => {
      const plan = await realGenerate()
      built()
      await delivered
      return plan
    })

    const { user, router, queryClient } = renderApp('/insights')
    await user.click(await screen.findByRole('button', { name: 'Generate my plan' }))
    await waitFor(() => expect(built).toHaveBeenCalled())

    // A signs out; B signs in on the same tab.
    await user.click(screen.getByRole('button', { name: /Account menu for/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }))
    await screen.findByRole('heading', { name: 'Welcome back' })
    await user.type(screen.getByLabelText('Email'), 'bea@example.test')
    await user.type(screen.getByLabelText('Password'), 'Password1234')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('navigation', { name: 'Main' })

    deliver()
    await waitFor(() => expect(queryClient.isMutating()).toBe(0))
    expect(queryClient.getQueryData(qk.plan)).toBeUndefined()

    await router.navigate('/insights')
    expect(await screen.findByText('You don’t have a plan yet')).toBeInTheDocument()
    expect(screen.queryByRole('article', { name: /financial plan from/i })).not.toBeInTheDocument()
  })
})

describe('safeNext', () => {
  it('only allows same-app relative paths', () => {
    expect(safeNext('/budgets')).toBe('/budgets')
    expect(safeNext('/transactions?category=dining#top')).toBe('/transactions?category=dining#top')
    expect(safeNext('//evil.example')).toBe('/dashboard')
    expect(safeNext('https://evil.example')).toBe('/dashboard')
    expect(safeNext('/\\evil.example')).toBe('/dashboard')
    expect(safeNext(null)).toBe('/dashboard')
  })

  it('rejects control characters the URL parser would strip into a protocol-relative URL', () => {
    // new URL('/\t/evil.example', origin) is https://evil.example/.
    for (const next of ['/\t/evil.example', '/\n/evil.example', '/\r/evil.example', '/\u0000/evil.example', '/budgets\u007F']) {
      expect(safeNext(next)).toBe('/dashboard')
    }
    // Percent-encoded, the same characters are just part of a same-app path.
    expect(safeNext('/%09/evil.example')).toBe('/%09/evil.example')
  })

  it('rejects dot segments that normalize into a protocol-relative URL', () => {
    // new URL('/.//evil.example', origin).pathname is '//evil.example': same origin as a URL, but
    // another site once handed to navigate() or the address bar.
    for (const next of ['/.//evil.example', '/..//evil.example', '/a/..//evil.example', '/%2e//evil.example', '/%2E%2E//evil.example', '/budgets/./..//evil.example']) {
      expect(safeNext(next)).toBe('/dashboard')
    }
    // Dot segments that stay inside the app are still fine.
    expect(safeNext('/settings/../budgets')).toBe('/budgets')
    expect(safeNext('/budgets/.//x')).toBe('/budgets//x')
  })

  it('sends a signed-in user to the dashboard, not an error page, from a crafted next link', async () => {
    await signInAsDemo()
    const { router } = renderApp('/login?next=%2F%09%2Fevil.example')
    await screen.findByRole('navigation', { name: 'Main' })
    expect(router.state.location.pathname).toBe('/dashboard')
  })

  it('sends a signed-in user to the dashboard from a next link with dot segments', async () => {
    await signInAsDemo()
    const { router } = renderApp('/login?next=%2F.%2F%2Fevil.example')
    await screen.findByRole('navigation', { name: 'Main' })
    expect(router.state.location.pathname).toBe('/dashboard')
  })

  it('signs in from a next link with dot segments and lands on the dashboard', async () => {
    const { user, router } = renderApp('/login?next=%2F..%2F%2Fevil.example')
    await user.type(await screen.findByLabelText('Email'), 'demo@auraeconomics.test')
    await user.type(screen.getByLabelText('Password'), 'DemoPassword2026')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('navigation', { name: 'Main' })
    expect(router.state.location.pathname).toBe('/dashboard')
  })

  it('signs in from a crafted next link and lands on the dashboard', async () => {
    const { user, router } = renderApp('/login?next=%2F%0A%2Fevil.example')
    await user.type(await screen.findByLabelText('Email'), 'demo@auraeconomics.test')
    await user.type(screen.getByLabelText('Password'), 'DemoPassword2026')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('navigation', { name: 'Main' })
    expect(router.state.location.pathname).toBe('/dashboard')
  })
})

/**
 * A real-backend build (VITE_API_MODE=http) must not bundle the mock backend: its database, seed
 * data and demo credentials. The bundler can only leave it out when nothing imports it statically
 * and every dynamic import of it sits behind a literal VITE_API_MODE check (see main.tsx).
 */
describe('mock code stays out of the http build', () => {
  const sources = import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}', '!/src/test/**', '!/src/api/mock/**'], {
    query: '?raw',
    import: 'default',
    eager: true,
  })
  /** Mock-only components: they may import the mock backend, but only ever load through lazy(). */
  const LAZY_ONLY = ['/src/features/settings/DemoControls', '/src/features/accounts/link/SandboxLinkDialog']
  const STATIC_IMPORT = /^\s*(?:import|export)\s+(?!type\s)(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm
  const DYNAMIC_IMPORT = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g
  const BUILD_GUARD = "import.meta.env.VITE_API_MODE !== 'http'"

  const resolve = (file: string, spec: string) => {
    const path = spec.startsWith('@/') ? `/src/${spec.slice(2)}` : spec.startsWith('.') ? new URL(spec, `file://${file}`).pathname : spec
    return path.replace(/\.(tsx?|js)$/, '')
  }
  const isMockOnly = (target: string) => target.startsWith('/src/api/mock/') || LAZY_ONLY.includes(target)
  const imports = (file: string, pattern: RegExp) => Array.from((sources[file] ?? '').matchAll(pattern), (m) => resolve(file, m[1] ?? ''))

  it('finds the source files', () => {
    expect(Object.keys(sources)).toContain('/src/features/auth/LoginPage.tsx')
  })

  it('has no static import of mock code outside the lazy-only components', () => {
    const offenders = Object.keys(sources).flatMap((file) =>
      LAZY_ONLY.includes(resolve(file, file)) ? [] : imports(file, STATIC_IMPORT).filter(isMockOnly).map((target) => `${file} → ${target}`),
    )
    expect(offenders).toEqual([])
  })

  it('puts every dynamic import of mock code behind the build-time mode check', () => {
    const files = Object.keys(sources).filter((file) => imports(file, DYNAMIC_IMPORT).some(isMockOnly))
    expect(files).toEqual(
      expect.arrayContaining(['/src/main.tsx', '/src/features/auth/LoginPage.tsx', '/src/features/settings/SettingsPage.tsx', '/src/features/accounts/link/useLinkLauncher.ts']),
    )
    expect(files.filter((file) => !(sources[file] ?? '').includes(BUILD_GUARD))).toEqual([])
  })
})
