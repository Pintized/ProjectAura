import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { authApi } from '@/api/auth'
import { isApiError } from '@/api/http'
import { DEMO_EMAIL, DEMO_PASSWORD } from '@/api/mock/demo'
import { server } from '@/api/mock/node'
import { renderApp, signInAsDemo } from '@/test/utils'

async function openProfile() {
  await signInAsDemo()
  const app = renderApp('/profile')
  await screen.findByRole('heading', { level: 1, name: 'Profile' })
  await screen.findByLabelText('Name (required)')
  return app
}

describe('ProfilePage', () => {
  it('prefills personal info and the financial profile, with email read-only', async () => {
    await openProfile()
    expect(screen.getByLabelText('Name (required)')).toHaveValue('Jordan Rivera')
    const email = screen.getByLabelText('Email')
    expect(email).toHaveValue(DEMO_EMAIL)
    expect(email).toHaveAttribute('readonly')
    expect(email).toHaveAccessibleDescription(/can’t be changed here/)
    expect(screen.getByRole('radio', { name: 'Moderate' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Build an emergency fund' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Pay off debt' })).not.toBeChecked()
    expect(screen.getByLabelText('Monthly take-home pay (optional)')).toHaveValue('5200')
  })

  it('marks the required name field', async () => {
    await openProfile()
    expect(screen.getByLabelText('Name (required)')).toHaveAttribute('aria-required', 'true')
  })

  it('saves changes and updates the name in the top-bar user menu', async () => {
    const { user } = await openProfile()
    expect(screen.getByRole('button', { name: 'Account menu for Jordan Rivera' })).toBeInTheDocument()
    // Live regions present before the save, so the confirmation is announced when it appears.
    const liveRegions = screen.getAllByRole('status')

    const name = screen.getByLabelText('Name (required)')
    await user.clear(name)
    await user.type(name, 'Sam Lee')
    await user.click(screen.getByRole('radio', { name: 'Conservative' }))
    await user.click(screen.getByRole('checkbox', { name: 'Pay off debt' }))
    const income = screen.getByLabelText('Monthly take-home pay (optional)')
    await user.clear(income)
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    const saved = await screen.findByText('Profile saved')
    expect(liveRegions).toContain(saved.closest('[role="status"]'))
    expect(await screen.findByRole('button', { name: 'Account menu for Sam Lee' })).toBeInTheDocument()
    expect(await authApi.me()).toMatchObject({
      displayName: 'Sam Lee',
      riskTolerance: 'conservative',
      goals: ['emergency_fund', 'pay_off_debt', 'invest_more', 'reduce_spending'],
      monthlyIncomeCents: null,
    })
  })

  it('validates the form before saving', async () => {
    const { user } = await openProfile()
    await user.clear(screen.getByLabelText('Name (required)'))
    for (const goal of ['Build an emergency fund', 'Invest more', 'Spend less']) {
      await user.click(screen.getByRole('checkbox', { name: goal }))
    }
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(await screen.findByText('Enter your name')).toBeInTheDocument()
    expect(screen.getByLabelText('Name (required)')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('Choose at least one goal')).toBeInTheDocument()
    expect((await authApi.me()).displayName).toBe('Jordan Rivera')
  })

  it('maps server field errors onto the matching fields', async () => {
    server.use(
      http.patch('*/api/v1/me', () =>
        HttpResponse.json(
          {
            error: {
              code: 'validation_error',
              message: 'Please fix the highlighted fields.',
              fieldErrors: { displayName: ['That name isn’t allowed.'], monthlyIncomeCents: ['Income must be zero or more.'] },
            },
          },
          { status: 422 },
        ),
      ),
    )
    const { user } = await openProfile()
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(await screen.findByText('That name isn’t allowed.')).toBeInTheDocument()
    expect(screen.getByLabelText('Name (required)')).toHaveAccessibleDescription(/That name isn’t allowed\./)
    expect(screen.getByLabelText('Monthly take-home pay (optional)')).toHaveAccessibleDescription(/Income must be zero or more\./)
    expect(screen.queryByText('Profile saved')).not.toBeInTheDocument()
  })

  it('shows server errors that match no field in the form-level alert', async () => {
    server.use(
      http.patch('*/api/v1/me', () =>
        HttpResponse.json(
          {
            error: {
              code: 'validation_error',
              message: 'Please fix the highlighted fields.',
              fieldErrors: { displayName: ['That name isn’t allowed.'], body: ['Your profile couldn’t be checked. Try again.'] },
            },
          },
          { status: 422 },
        ),
      ),
    )
    const { user } = await openProfile()
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(await screen.findByText('Your profile couldn’t be checked. Try again.')).toBeInTheDocument()
    const alert = screen.getByText('We couldn’t save your profile').closest('[role="alert"]')
    expect(alert).toHaveTextContent('Your profile couldn’t be checked. Try again.')
    // The matched error still goes under its field.
    expect(screen.getByLabelText('Name (required)')).toHaveAccessibleDescription(/That name isn’t allowed\./)
  })

  it('shows a clear error when the save fails', async () => {
    server.use(http.patch('*/api/v1/me', () => HttpResponse.json({ error: { code: 'server_error', message: 'Saving is down right now.' } }, { status: 500 })))
    const { user } = await openProfile()
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('We couldn’t save your profile')
    expect(alert).toHaveTextContent('Saving is down right now.')
  })
})

describe('Delete account (Scope FR20)', () => {
  it('requires typing DELETE, then deletes everything and ends on /login with the session gone', async () => {
    const { user, router } = await openProfile()
    await user.click(screen.getByRole('button', { name: 'Delete account' }))

    const dialog = await screen.findByRole('alertdialog', { name: 'Delete your account?' })
    expect(dialog).toHaveTextContent(/AI financial plans/)
    expect(dialog).toHaveTextContent(/chat history/)
    const confirm = within(dialog).getByRole('button', { name: 'Delete everything' })
    const input = within(dialog).getByLabelText('Type DELETE to confirm')
    expect(input).toHaveFocus()
    expect(confirm).toBeDisabled()

    await user.type(input, 'delete')
    expect(confirm).toBeDisabled()
    await user.clear(input)
    await user.type(input, 'DELETE')
    expect(confirm).toBeEnabled()
    await user.click(confirm)

    await screen.findByRole('heading', { name: 'Welcome back' })
    expect(router.state.location.pathname).toBe('/login')
    const me = await authApi.me().catch((error: unknown) => error)
    expect(isApiError(me) && me.status).toBe(401)
    // The account itself is gone, not just the session.
    const login = await authApi.login({ email: DEMO_EMAIL, password: DEMO_PASSWORD }).catch((error: unknown) => error)
    expect(isApiError(login) && login.code).toBe('invalid_credentials')
  })

  it('can be cancelled without deleting anything', async () => {
    const { user, router } = await openProfile()
    await user.click(screen.getByRole('button', { name: 'Delete account' }))
    const dialog = await screen.findByRole('alertdialog')
    await user.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'DELETE')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Delete account' })).toHaveFocus()
    expect(router.state.location.pathname).toBe('/profile')
    expect((await authApi.me()).displayName).toBe('Jordan Rivera')

    // Reopening starts fresh.
    await user.click(screen.getByRole('button', { name: 'Delete account' }))
    expect(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete everything' })).toBeDisabled()
  })

  it('keeps the dialog open and explains when deletion fails', async () => {
    server.use(http.delete('*/api/v1/me', () => HttpResponse.json({ error: { code: 'server_error', message: 'Please try again later.' } }, { status: 500 })))
    const { user, router } = await openProfile()
    await user.click(screen.getByRole('button', { name: 'Delete account' }))
    const dialog = await screen.findByRole('alertdialog')
    await user.type(within(dialog).getByLabelText('Type DELETE to confirm'), 'DELETE')
    await user.click(within(dialog).getByRole('button', { name: 'Delete everything' }))

    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('We couldn’t delete your account')
    expect(alert).toHaveTextContent('Please try again later.')
    expect(router.state.location.pathname).toBe('/profile')
  })
})
