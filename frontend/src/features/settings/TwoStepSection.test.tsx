import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { authApi } from '@/api/auth'
import { DEMO_EMAIL, DEMO_PASSWORD } from '@/api/mock/demo'
import { currentStep, totpAt } from '@/api/mock/totp'
import { renderApp, signInAsDemo } from '@/test/utils'

/** Turns two-step sign-in on for the demo user through the API, as a test setup step. */
async function enableThroughApi(): Promise<{ secret: string; codes: string[] }> {
  const { secret } = await authApi.mfaEnroll()
  const { recoveryCodes } = await authApi.mfaVerify({ code: await totpAt(secret, currentStep()), password: DEMO_PASSWORD })
  return { secret, codes: recoveryCodes }
}

async function openSettings() {
  await signInAsDemo()
  const app = renderApp('/settings')
  await screen.findByRole('heading', { level: 1, name: 'Settings' })
  return app
}

describe('Two-step sign-in (Scope FR18, NFR4)', () => {
  it('turns on from Settings with a QR code, then shows ten backup codes once', async () => {
    const { user } = await openSettings()
    await user.click(await screen.findByRole('button', { name: 'Turn on two-step sign-in' }))

    const dialog = await screen.findByRole('dialog', { name: 'Turn on two-step sign-in' })
    expect(await within(dialog).findByRole('img', { name: 'QR code for your authenticator app' })).toBeInTheDocument()
    const secret = (await within(dialog).findByLabelText('Setup key')).textContent?.replace(/\s/g, '') ?? ''
    expect(secret).toMatch(/^[A-Z2-7]{32}$/)

    await user.click(within(dialog).getByRole('button', { name: 'Turn on' }))
    expect(await within(dialog).findByText('Enter the 6-digit code from your app')).toBeInTheDocument() // checked before sending

    await user.type(within(dialog).getByLabelText('6-digit code'), await totpAt(secret, currentStep()))
    await user.type(within(dialog).getByLabelText('Password'), 'wrong-password-1')
    await user.click(within(dialog).getByRole('button', { name: 'Turn on' }))
    expect(await within(dialog).findByText('That password is incorrect.')).toBeInTheDocument() // shown on the field

    await user.clear(within(dialog).getByLabelText('Password'))
    await user.type(within(dialog).getByLabelText('Password'), DEMO_PASSWORD)
    await user.click(within(dialog).getByRole('button', { name: 'Turn on' }))

    const done = await screen.findByRole('dialog', { name: 'Two-step sign-in is on' })
    expect(within(within(done).getByRole('list', { name: 'Backup codes' })).getAllByRole('listitem')).toHaveLength(10)
    await user.click(within(done).getByRole('button', { name: 'I’ve saved my codes' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByText('On')).toBeInTheDocument()
    expect(screen.getByText(/unused backup/)).toHaveTextContent('You have 10 unused backup codes.')
  })

  it('asks for the code at sign-in, and a backup code works when the phone is lost', async () => {
    await signInAsDemo()
    const { codes } = await enableThroughApi()
    await authApi.logout()

    const { user, router } = renderApp('/login')
    await user.type(await screen.findByLabelText('Email'), DEMO_EMAIL)
    await user.type(screen.getByLabelText('Password'), DEMO_PASSWORD)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    const code = await screen.findByLabelText('Two-step code')
    await waitFor(() => expect(code).toHaveFocus())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument() // the prompt is not an error

    await user.type(code, 'aaaaa-bbbbb')
    await user.click(screen.getByRole('button', { name: 'Verify and sign in' }))
    expect(await screen.findByText(/That code didn’t work/)).toBeInTheDocument()

    await user.clear(code)
    await user.type(code, codes[0] ?? '')
    await user.click(screen.getByRole('button', { name: 'Verify and sign in' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/dashboard'))
    expect((await authApi.mfaStatus()).recoveryCodesLeft).toBe(9)
  })

  it('turns off with a backup code and the password', async () => {
    await signInAsDemo()
    const { codes } = await enableThroughApi()
    const { user } = renderApp('/settings')
    await user.click(await screen.findByRole('button', { name: 'Turn off' }))
    const dialog = await screen.findByRole('dialog', { name: 'Turn off two-step sign-in?' })
    await user.type(within(dialog).getByLabelText('Code'), codes[1] ?? '')
    await user.type(within(dialog).getByLabelText('Password'), DEMO_PASSWORD)
    await user.click(within(dialog).getByRole('button', { name: 'Turn off' }))
    expect(await screen.findByRole('button', { name: 'Turn on two-step sign-in' })).toBeInTheDocument()
    expect(await authApi.mfaStatus()).toEqual({ enabled: false, recoveryCodesLeft: 0 })
  })

  it('replaces the backup codes and warns when they run low', async () => {
    await signInAsDemo()
    const { codes } = await enableThroughApi()
    // Use up seven codes, leaving three.
    for (const code of codes.slice(0, 7)) {
      await authApi.logout()
      await authApi.login({ email: DEMO_EMAIL, password: DEMO_PASSWORD, mfaCode: code })
    }
    const { user } = renderApp('/settings')
    expect(await screen.findByText('You’re running low on backup codes')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Get new backup codes' }))
    const dialog = await screen.findByRole('dialog', { name: 'Get new backup codes' })
    await user.type(within(dialog).getByLabelText('Code'), codes[7] ?? '')
    await user.type(within(dialog).getByLabelText('Password'), DEMO_PASSWORD)
    await user.click(within(dialog).getByRole('button', { name: 'Get new codes' }))

    const result = await screen.findByRole('dialog', { name: 'Your new backup codes' })
    const fresh = within(within(result).getByRole('list', { name: 'Backup codes' })).getAllByRole('listitem').map((li) => li.textContent)
    expect(fresh).toHaveLength(10)
    expect(fresh).not.toContain(codes[8])
    await user.click(within(result).getByRole('button', { name: 'I’ve saved my codes' }))
    expect(await screen.findByText(/You have/)).toHaveTextContent('You have 10 unused backup codes.')
    expect(screen.queryByText('You’re running low on backup codes')).not.toBeInTheDocument()
  })
})
