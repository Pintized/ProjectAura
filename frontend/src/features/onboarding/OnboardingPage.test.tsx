import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { authApi } from '@/api/auth'
import { server } from '@/api/mock/node'
import { renderApp, signInAsDemo, signInAsNewUser } from '@/test/utils'

const progress = () => screen.getByRole('progressbar', { name: 'Setup progress' })

async function startOnboarding() {
  await signInAsNewUser()
  const app = renderApp('/onboarding')
  await screen.findByRole('heading', { level: 1, name: 'Let’s personalize your dashboard' })
  return app
}

describe('OnboardingPage (Scope FR19)', () => {
  it('walks through all three steps and lands on Accounts with the welcome flag', async () => {
    const { user, router } = await startOnboarding()
    expect(progress()).toHaveAttribute('aria-valuetext', 'Step 1 of 3: Comfort with risk')
    expect(screen.getByText(/never sees your full account numbers/)).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'Moderate' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))

    expect(progress()).toHaveAttribute('aria-valuetext', 'Step 2 of 3: Your goals')
    // Focus moves to the new question so screen readers announce the step.
    expect(screen.getByRole('heading', { level: 2, name: 'What are you working toward?' })).toHaveFocus()
    await user.click(screen.getByRole('checkbox', { name: 'Build an emergency fund' }))
    await user.click(screen.getByRole('checkbox', { name: 'Save for retirement' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))

    expect(progress()).toHaveAttribute('aria-valuetext', 'Step 3 of 3: Monthly income')
    await user.type(screen.getByLabelText('Monthly take-home pay (optional)'), '4,500')
    await user.click(screen.getByRole('button', { name: 'Finish setup' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/accounts'))
    expect(router.state.location.search).toBe('?welcome=1')
    expect(await authApi.me()).toMatchObject({
      onboardingComplete: true,
      riskTolerance: 'moderate',
      goals: ['emergency_fund', 'retirement'],
      monthlyIncomeCents: 450_000,
    })
  })

  it('lets the income question be skipped', async () => {
    const { user, router } = await startOnboarding()
    await user.click(screen.getByRole('radio', { name: 'Conservative' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('checkbox', { name: 'Pay off debt' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.type(screen.getByLabelText('Monthly take-home pay (optional)'), 'not a number')
    await user.click(screen.getByRole('button', { name: 'Skip' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/accounts'))
    expect(await authApi.me()).toMatchObject({ onboardingComplete: true, monthlyIncomeCents: null, goals: ['pay_off_debt'] })
  })

  it('blocks Next with an announced error until a risk tolerance is chosen', async () => {
    const { user } = await startOnboarding()
    await user.click(screen.getByRole('button', { name: 'Next' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Choose the option that fits you best')
    expect(progress()).toHaveAttribute('aria-valuetext', 'Step 1 of 3: Comfort with risk')
    // The group carries the error, and focus goes to the first choice.
    expect(screen.getByRole('group', { name: /risk tolerance/i })).toHaveAccessibleDescription(/Choose the option that fits you best/)
    expect(screen.getByRole('radio', { name: 'Conservative' })).toHaveFocus()

    await user.click(screen.getByRole('radio', { name: 'Aggressive' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(progress()).toHaveAttribute('aria-valuetext', 'Step 2 of 3: Your goals')
  })

  it('blocks Next with an announced error when no goal is chosen', async () => {
    const { user } = await startOnboarding()
    await user.click(screen.getByRole('radio', { name: 'Moderate' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Choose at least one goal')
    expect(progress()).toHaveAttribute('aria-valuetext', 'Step 2 of 3: Your goals')
    expect(screen.getByRole('checkbox', { name: 'Build an emergency fund' })).toHaveAccessibleDescription(/Choose at least one goal/)
  })

  it('rejects an income that is not a number', async () => {
    const { user, router } = await startOnboarding()
    await user.click(screen.getByRole('radio', { name: 'Moderate' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('checkbox', { name: 'Invest more' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.type(screen.getByLabelText('Monthly take-home pay (optional)'), 'lots')
    await user.click(screen.getByRole('button', { name: 'Finish setup' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Enter an amount like 4,500, or leave it blank')
    expect(screen.getByLabelText('Monthly take-home pay (optional)')).toHaveAttribute('aria-invalid', 'true')
    expect(router.state.location.pathname).toBe('/onboarding')
  })

  it('keeps earlier answers when going Back', async () => {
    const { user } = await startOnboarding()
    await user.click(screen.getByRole('radio', { name: 'Aggressive' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('button', { name: 'Back' }))

    expect(progress()).toHaveAttribute('aria-valuetext', 'Step 1 of 3: Comfort with risk')
    expect(screen.getByRole('radio', { name: 'Aggressive' })).toBeChecked()
  })

  it('shows the server’s error and stays on the page when saving fails', async () => {
    server.use(
      http.patch('*/api/v1/me', () => HttpResponse.json({ error: { code: 'server_error', message: 'The server is having a moment.' } }, { status: 500 })),
    )
    const { user, router } = await startOnboarding()
    await user.click(screen.getByRole('radio', { name: 'Moderate' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('checkbox', { name: 'Spend less' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('button', { name: 'Finish setup' }))

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('We couldn’t save your answers')).toBeInTheDocument()
    expect(alert).toHaveTextContent('The server is having a moment.')
    expect(router.state.location.pathname).toBe('/onboarding')
  })

  it('moves back to the question the server rejected', async () => {
    server.use(
      http.patch('*/api/v1/me', () =>
        HttpResponse.json(
          { error: { code: 'validation_error', message: 'Please fix the highlighted fields.', fieldErrors: { goals: ['Pick goals from the list.'] } } },
          { status: 422 },
        ),
      ),
    )
    const { user } = await startOnboarding()
    await user.click(screen.getByRole('radio', { name: 'Moderate' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('checkbox', { name: 'Save for travel' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('button', { name: 'Finish setup' }))

    expect(await screen.findByText('Pick goals from the list.')).toBeInTheDocument()
    expect(progress()).toHaveAttribute('aria-valuetext', 'Step 2 of 3: Your goals')
  })

  it('shows the server’s message when it rejects something no question covers', async () => {
    // e.g. a model-level validator error, which the contract's FastAPI handler sends under "body".
    server.use(
      http.patch('*/api/v1/me', () =>
        HttpResponse.json(
          { error: { code: 'validation_error', message: 'Please fix the highlighted fields.', fieldErrors: { body: ['Your answers couldn’t be checked. Try again.'] } } },
          { status: 422 },
        ),
      ),
    )
    const { user, router } = await startOnboarding()
    await user.click(screen.getByRole('radio', { name: 'Moderate' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('checkbox', { name: 'Save for a home' }))
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(screen.getByRole('button', { name: 'Finish setup' }))

    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('We couldn’t save your answers')).toBeInTheDocument()
    expect(alert).toHaveTextContent('Your answers couldn’t be checked. Try again.')
    expect(progress()).toHaveAttribute('aria-valuetext', 'Step 3 of 3: Monthly income')
    expect(screen.getByRole('button', { name: 'Finish setup' })).toBeEnabled()
    expect(router.state.location.pathname).toBe('/onboarding')
  })

  it('ignores the second click of a double-click, so no question is skipped', async () => {
    const { user, router } = await startOnboarding()
    await user.click(screen.getByRole('radio', { name: 'Moderate' }))
    await user.dblClick(screen.getByRole('button', { name: 'Next' }))
    expect(progress()).toHaveAttribute('aria-valuetext', 'Step 2 of 3: Your goals')
    // The extra click didn't run Next on the empty goals step.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    await user.click(screen.getByRole('checkbox', { name: 'Pay for education' }))
    await user.dblClick(screen.getByRole('button', { name: 'Next' }))
    // The extra click didn't press "Finish setup", so the optional income question is still shown.
    expect(progress()).toHaveAttribute('aria-valuetext', 'Step 3 of 3: Monthly income')
    expect(screen.getByLabelText('Monthly take-home pay (optional)')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/onboarding')
    expect((await authApi.me()).onboardingComplete).toBe(false)

    await user.dblClick(screen.getByRole('button', { name: 'Back' }))
    expect(progress()).toHaveAttribute('aria-valuetext', 'Step 2 of 3: Your goals')
  })

  it('sends a user who already finished setup to the dashboard without changing their answers', async () => {
    const before = await signInAsDemo()
    const { router } = renderApp('/onboarding')

    await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard'))
    expect(screen.queryByRole('heading', { name: 'Let’s personalize your dashboard' })).not.toBeInTheDocument()
    expect(await authApi.me()).toMatchObject({ monthlyIncomeCents: before.monthlyIncomeCents, goals: before.goals, riskTolerance: before.riskTolerance })
  })

  it('signs out from the onboarding screen', async () => {
    const { user, router } = await startOnboarding()
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    await screen.findByRole('heading', { name: 'Welcome back' })
    expect(router.state.location.pathname).toBe('/login')
  })

  it('stays signed in and says so when signing out fails, because the server session is still valid', async () => {
    server.use(http.post('*/api/v1/auth/logout', () => HttpResponse.error()))
    const { user, router } = await startOnboarding()
    await user.click(screen.getByRole('button', { name: 'Sign out' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t sign you out. Check your connection and try again.')
    expect(router.state.location.pathname).toBe('/onboarding')
    expect(screen.getByRole('heading', { level: 1, name: 'Let’s personalize your dashboard' })).toBeInTheDocument()
    expect((await authApi.me()).email).toBe('taylor@example.test')

    // Trying again once the connection is back works, and the alert goes away with the page.
    server.resetHandlers()
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    await screen.findByRole('heading', { name: 'Welcome back' })
    expect(router.state.location.pathname).toBe('/login')
    expect(screen.queryByText(/couldn’t sign you out/)).not.toBeInTheDocument()
  })

  it('goes to sign-in when the server says the session had already ended (401)', async () => {
    server.use(
      http.post('*/api/v1/auth/logout', () =>
        HttpResponse.json({ error: { code: 'unauthorized', message: 'Please sign in to continue.' } }, { status: 401 }),
      ),
    )
    const { user, router } = await startOnboarding()
    await user.click(screen.getByRole('button', { name: 'Sign out' }))

    await screen.findByRole('heading', { name: 'Welcome back' })
    expect(router.state.location.pathname).toBe('/login')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
