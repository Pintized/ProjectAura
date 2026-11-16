import { screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { authApi } from '@/api/auth'
import { DEMO_EMAIL, DEMO_PASSWORD } from '@/api/mock/demo'
import { renderApp, signInAsDemo } from '@/test/utils'

const NEW_PASSWORD = 'BrandNewPassw0rd'

describe('Password reset (Scope FR18)', () => {
  it('goes from the sign-in page to a new password by emailed link', async () => {
    const { user, router } = renderApp('/login')
    await user.click(await screen.findByRole('link', { name: 'Forgot password?' }))
    await screen.findByRole('heading', { level: 1, name: 'Reset your password' })

    await user.type(screen.getByLabelText('Email'), DEMO_EMAIL)
    await user.click(screen.getByRole('button', { name: 'Send reset link' }))
    await screen.findByRole('heading', { level: 1, name: 'Check your email' })

    // Demo mode shows the link that the real backend would email.
    await user.click(await screen.findByRole('link', { name: 'Open the reset link' }))
    await screen.findByRole('heading', { level: 1, name: 'Choose a new password' })
    expect(router.state.location.pathname).toBe('/reset-password')

    await user.type(screen.getByLabelText('New password'), NEW_PASSWORD)
    await user.type(screen.getByLabelText('Confirm new password'), 'SomethingElse1')
    await user.click(screen.getByRole('button', { name: 'Change password' }))
    expect(await screen.findByText('Passwords don’t match')).toBeInTheDocument()

    await user.clear(screen.getByLabelText('Confirm new password'))
    await user.type(screen.getByLabelText('Confirm new password'), NEW_PASSWORD)
    await user.click(screen.getByRole('button', { name: 'Change password' }))
    await screen.findByRole('heading', { level: 1, name: 'Password changed' })

    await expect(authApi.login({ email: DEMO_EMAIL, password: DEMO_PASSWORD })).rejects.toMatchObject({ code: 'invalid_credentials' })
    await expect(authApi.login({ email: DEMO_EMAIL, password: NEW_PASSWORD })).resolves.toMatchObject({ email: DEMO_EMAIL })
  })

  it('says the same thing for an email with no account', async () => {
    const { user } = renderApp('/forgot-password')
    await user.type(await screen.findByLabelText('Email'), 'nobody@example.test')
    await user.click(screen.getByRole('button', { name: 'Send reset link' }))
    await screen.findByRole('heading', { level: 1, name: 'Check your email' })
    expect(screen.getByText(/If an account exists for/)).toHaveTextContent('nobody@example.test')
    expect(screen.queryByRole('link', { name: 'Open the reset link' })).not.toBeInTheDocument() // nothing was sent
  })

  it('explains an invalid or missing link and offers a new one', async () => {
    const { user } = renderApp('/reset-password?token=made-up')
    await user.type(await screen.findByLabelText('New password'), NEW_PASSWORD)
    await user.type(screen.getByLabelText('Confirm new password'), NEW_PASSWORD)
    await user.click(screen.getByRole('button', { name: 'Change password' }))
    await screen.findByRole('heading', { level: 1, name: 'This link doesn’t work' })
    expect(screen.getByRole('link', { name: 'Request a new link' })).toHaveAttribute('href', '/forgot-password')
  })

  it('opens from a browser that is still signed in, and signs it out', async () => {
    await signInAsDemo()
    await authApi.forgotPassword({ email: DEMO_EMAIL })
    const { lastResetLink } = await import('@/api/mock/db')
    const link = (await lastResetLink()) ?? ''
    const { user } = renderApp(link)
    await user.type(await screen.findByLabelText('New password'), NEW_PASSWORD)
    await user.type(screen.getByLabelText('Confirm new password'), NEW_PASSWORD)
    await user.click(screen.getByRole('button', { name: 'Change password' }))
    await screen.findByRole('heading', { level: 1, name: 'Password changed' })
    await waitFor(async () => expect(authApi.me()).rejects.toMatchObject({ status: 401 }))
  })
})
