import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { authApi } from '@/api/auth'
import { getFaults, setFaults } from '@/api/mock/faults'
import { server } from '@/api/mock/node'
import { profileApi } from '@/api/profile'
import { renderApp, signInAsDemo } from '@/test/utils'

async function openSettings() {
  await signInAsDemo()
  const app = renderApp('/settings')
  await screen.findByRole('heading', { level: 1, name: 'Settings' })
  await screen.findByRole('switch', { name: 'Budget alerts' })
  return app
}

describe('SettingsPage: appearance', () => {
  it('applies the chosen theme to the document', async () => {
    const { user } = await openSettings()
    const theme = screen.getByRole('group', { name: 'Theme' })
    expect(within(theme).getByRole('radio', { name: 'System' })).toBeChecked()

    await user.click(within(theme).getByRole('radio', { name: 'Dark' }))
    expect(within(theme).getByRole('radio', { name: 'Dark' })).toBeChecked()
    expect(document.documentElement.dataset.theme).toBe('dark')

    await user.click(within(theme).getByRole('radio', { name: 'Light' }))
    expect(document.documentElement.dataset.theme).toBe('light')
  })
})

describe('SettingsPage: preferences', () => {
  it('persists a toggle so a fresh load shows the new value', async () => {
    const { user, unmount } = await openSettings()
    const alerts = screen.getByRole('switch', { name: 'Budget alerts' })
    expect(alerts).toBeChecked()
    expect(alerts).toHaveAccessibleDescription(/reaches 95% of its monthly budget/)

    await user.click(alerts)
    expect(alerts).not.toBeChecked() // optimistic
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    expect((await profileApi.preferences()).budgetAlertsEnabled).toBe(false)

    unmount()
    renderApp('/settings')
    const reloaded = await screen.findByRole('switch', { name: 'Budget alerts' })
    expect(reloaded).not.toBeChecked()
  })

  it('explains what the AI sees and reflects the profile-sharing switch', async () => {
    const { user } = await openSettings()
    const explainer = screen.getByRole('region', { name: 'What the AI sees' })
    expect(explainer).toHaveTextContent(/Full account numbers/)
    expect(explainer).toHaveTextContent(/bank username, password/)
    expect(explainer).toHaveTextContent(/not licensed financial advice/)
    expect(within(explainer).getByText('AI-generated')).toBeInTheDocument()
    expect(explainer).toHaveTextContent(/Your risk tolerance and goals, because “Use my profile in AI answers” is on/)

    await user.click(screen.getByRole('switch', { name: 'Use my profile in AI answers' }))
    expect(explainer).toHaveTextContent(/Not shared right now: your risk tolerance and goals/)
    await waitFor(async () => expect((await profileApi.preferences()).aiUsesProfile).toBe(false))
  })

  it('saves the data refresh cadence', async () => {
    const { user } = await openSettings()
    const cadence = screen.getByRole('group', { name: 'How often to update your bank data' })
    expect(within(cadence).getByRole('radio', { name: 'Daily (automatic)' })).toBeChecked()

    await user.click(within(cadence).getByRole('radio', { name: 'Manual only' }))
    expect(within(cadence).getByRole('radio', { name: 'Manual only' })).toBeChecked()
    await waitFor(async () => expect((await profileApi.preferences()).refreshCadence).toBe('manual'))
  })

  it('rolls a toggle back and explains when saving fails', async () => {
    server.use(
      http.patch('*/api/v1/me/preferences', () => HttpResponse.json({ error: { code: 'server_error', message: 'Settings are read-only right now.' } }, { status: 500 })),
    )
    const { user } = await openSettings()
    const alerts = screen.getByRole('switch', { name: 'Budget alerts' })
    await user.click(alerts)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('We couldn’t save that change')
    expect(alert).toHaveTextContent('Settings are read-only right now.')
    await waitFor(() => expect(alerts).toBeChecked())
  })

  it('keeps each control in sync with the server when an earlier save fails after a later one succeeds', async () => {
    // Hold the budget-alerts save until the AI save has finished, then fail it.
    let failBudgetSave = () => {}
    const budgetSaveHeld = new Promise<void>((resolve) => {
      failBudgetSave = resolve
    })
    server.use(
      http.patch('*/api/v1/me/preferences', async ({ request }) => {
        const body: unknown = await request.clone().json()
        if (typeof body !== 'object' || body === null || !('budgetAlertsEnabled' in body)) return undefined
        await budgetSaveHeld
        return HttpResponse.json({ error: { code: 'server_error', message: 'Alerts couldn’t be saved.' } }, { status: 500 })
      }),
    )
    const { user } = await openSettings()
    const alerts = screen.getByRole('switch', { name: 'Budget alerts' })
    const aiProfile = screen.getByRole('switch', { name: 'Use my profile in AI answers' })

    await user.click(alerts)
    await user.click(aiProfile)
    // Each section reports its own save: the AI one is done while the alerts one is still going.
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    expect(screen.getByText('Saving…')).toBeInTheDocument()

    failBudgetSave()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('We couldn’t save that change')
    expect(alert).toHaveTextContent('Alerts couldn’t be saved.')
    // The failed save's rollback doesn't undo the AI change that did save.
    await waitFor(() => expect(alerts).toBeChecked())
    await waitFor(() => expect(aiProfile).not.toBeChecked())
    expect(await profileApi.preferences()).toMatchObject({ budgetAlertsEnabled: true, aiUsesProfile: false })
  })

  it('shows an error with a retry when settings fail to load', async () => {
    let calls = 0
    server.use(
      http.get('*/api/v1/me/preferences', () => {
        calls += 1
        return calls === 1 ? HttpResponse.json({ error: { code: 'server_error', message: 'Temporarily unavailable.' } }, { status: 500 }) : undefined
      }),
    )
    await signInAsDemo()
    const { user } = renderApp('/settings')
    expect(await screen.findByText('We couldn’t load your settings')).toBeInTheDocument()
    // Appearance doesn't depend on the server, so it still works.
    expect(screen.getByRole('group', { name: 'Theme' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('switch', { name: 'Budget alerts' })).toBeChecked()
  })
})

describe('SettingsPage: demo controls (mock mode)', () => {
  it('toggles mock faults', async () => {
    const { user } = await openSettings()
    // Loaded on demand, so a real-backend build never ships the mock backend.
    expect(await screen.findByRole('heading', { name: 'Demo controls' })).toBeInTheDocument()

    const ai = await screen.findByRole('switch', { name: 'Simulate AI outage' })
    expect(ai).toHaveAccessibleDescription(/AI plan, budget tips, and assistant/)
    await user.click(ai)
    expect(ai).toBeChecked()
    expect(getFaults().llmUnavailable).toBe(true)

    await user.click(screen.getByRole('switch', { name: 'Simulate bank connection outage' }))
    await user.click(screen.getByRole('switch', { name: 'Simulate slow network' }))
    expect(getFaults()).toEqual({ llmUnavailable: true, aggregatorDown: true, slowNetwork: true })

    await user.click(ai)
    expect(getFaults().llmUnavailable).toBe(false)
  })

  it('resets demo data after confirmation and signs out', async () => {
    await signInAsDemo()
    await profileApi.update({ displayName: 'Changed Name' })
    setFaults({ aggregatorDown: true })
    const { user, router } = renderApp('/settings')
    expect(await screen.findByRole('switch', { name: 'Simulate bank connection outage' })).toBeChecked()

    await user.click(screen.getByRole('button', { name: 'Reset demo data' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Reset all demo data?' })
    await user.click(within(dialog).getByRole('button', { name: 'Reset and sign out' }))

    await screen.findByRole('heading', { name: 'Welcome back' })
    expect(router.state.location.pathname).toBe('/login')
    expect(getFaults()).toEqual({ llmUnavailable: false, aggregatorDown: false, slowNetwork: false })
    expect((await signInAsDemo()).displayName).toBe('Jordan Rivera')
  })

  it('keeps everything when the reset is cancelled', async () => {
    const { user, router } = await openSettings()
    await user.click(await screen.findByRole('button', { name: 'Reset demo data' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(router.state.location.pathname).toBe('/settings')
    expect((await authApi.me()).displayName).toBe('Jordan Rivera')
  })
})
