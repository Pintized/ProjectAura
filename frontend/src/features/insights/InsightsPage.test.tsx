import { act, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/http'
import { insightsApi } from '@/api/insights'
import { qk } from '@/api/keys'
import { setFaults } from '@/api/mock/faults'
import { profileApi } from '@/api/profile'
import type { FinancialPlan } from '@/api/schemas'
import { AssistantContext } from '@/app/layout/assistantContext'
import { formatDate } from '@/lib/format'
import { renderWithProviders, signInAsDemo, signInAsNewUser } from '@/test/utils'
import InsightsPage from './InsightsPage'

const STARTED = 'Analyzing your accounts… This usually takes a few seconds.'

/** The real AssistantPanel lives in AppShell, so the page is rendered with a stub context. */
function renderInsights(openAssistant = vi.fn()) {
  const utils = renderWithProviders(
    <AssistantContext.Provider value={{ openAssistant }}>
      <InsightsPage />
    </AssistantContext.Provider>,
    { path: '/insights' },
  )
  return { ...utils, openAssistant }
}

async function findPlan() {
  return screen.findByRole('article', { name: /financial plan from/i })
}

/** Holds plan generation open until `release()` is called, then lets the real mock backend answer. */
function holdGeneration() {
  const realGenerate = insightsApi.generatePlan
  let release: (() => void) | undefined
  const spy = vi.spyOn(insightsApi, 'generatePlan').mockImplementation(
    () =>
      new Promise<FinancialPlan>((resolve, reject) => {
        release = () => void realGenerate().then(resolve, reject)
      }),
  )
  return {
    spy,
    release: async () => {
      await waitFor(() => expect(release).toBeDefined())
      await act(async () => release?.())
    },
  }
}

/** Serves a saved plan with some fields replaced, to reach states the deterministic mock never produces. */
async function servePlan(patch: (plan: FinancialPlan) => FinancialPlan) {
  const plan = patch(await insightsApi.generatePlan())
  vi.spyOn(insightsApi, 'getPlan').mockResolvedValue(plan)
  return plan
}

describe('InsightsPage (G-02 / SC-03)', () => {
  it('explains the plan, then generates one with a savings goal, spending adjustment, investment comment, and disclaimer', async () => {
    await signInAsDemo()
    const { user } = renderInsights()

    expect(await screen.findByRole('heading', { level: 1, name: 'Your financial plan' })).toBeInTheDocument()
    expect(await screen.findByText(/don’t have a plan yet/)).toBeInTheDocument()
    expect(screen.getByText('A savings goal')).toBeInTheDocument()
    expect(screen.getByText('A spending adjustment')).toBeInTheDocument()
    expect(screen.getByText('A comment on your investments')).toBeInTheDocument()
    expect(screen.getByText(/built only from your linked-account data/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Generate my plan' }))

    const plan = await findPlan()
    // The button that started generation is gone, so focus moves to the new plan.
    await waitFor(() => expect(plan).toHaveFocus())
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    for (const name of ['Summary', 'What we noticed', 'Your next steps', 'Savings goal', 'Spending adjustment', 'Investments']) {
      expect(within(plan).getByRole('heading', { level: 2, name })).toBeInTheDocument()
    }

    // Meta row: dates, health label (icon + text), and the AI label (FR14).
    expect(within(plan).getByText(/Based on data as of/)).toBeInTheDocument()
    expect(within(plan).getByText(/^(Needs attention|On track|Strong)$/)).toBeInTheDocument()
    expect(within(plan).getByText('AI-generated')).toBeInTheDocument()

    // Savings goal: jargon explainer, progress meter, and the read-only note.
    // The jargon explainer is a button named by the term (with or without a "what does this mean?" suffix).
    expect(within(plan).getByRole('button', { name: /^emergency fund\b/ })).toBeInTheDocument()
    expect(within(plan).getByRole('meter', { name: /Savings goal progress/ })).toBeInTheDocument()
    expect(within(plan).getByText('Monthly contribution')).toBeInTheDocument()
    expect(within(plan).getByText(/never moves money\. To start saving, set up an automatic transfer at your bank/)).toBeInTheDocument()

    // Spending adjustment and investment comment.
    expect(within(plan).getByText(/Frees up/)).toBeInTheDocument()
    expect(within(plan).getByText(/portfolio is/)).toBeInTheDocument()
    expect(within(plan).getByText(/used in this plan:/)).toBeInTheDocument()
    expect(within(plan).getByText('Moderate')).toBeInTheDocument()
    expect(within(plan).getByRole('button', { name: /^allocation\b/ })).toBeInTheDocument()

    // Disclaimer and model transparency (Scope NFR15).
    expect(within(plan).getByText(/not licensed financial advice/)).toBeInTheDocument()
    expect(within(plan).getByText('Model: mock-llm · Prompt plan-v2')).toBeInTheDocument()

    expect(screen.getByText('Your new plan is ready.')).toHaveAttribute('role', 'status')
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeEnabled()
  })

  it('shows the disclaimer that came with the plan, not a generic one (FR14)', async () => {
    await signInAsDemo()
    await servePlan((plan) => ({ ...plan, disclaimer: 'Custom disclaimer XYZ: projections only.' }))
    renderInsights()

    const plan = await findPlan()
    expect(within(plan).getByText('Custom disclaimer XYZ: projections only.')).toBeInTheDocument()
    expect(within(plan).queryByText(/not licensed financial advice/)).not.toBeInTheDocument()
  })

  it('lists next steps in priority order with an area label', async () => {
    await signInAsDemo()
    const generated = await insightsApi.generatePlan()
    renderInsights()

    const plan = await findPlan()
    const steps = within(plan).getAllByRole('list').find((list) => list.tagName === 'OL')
    expect(steps).toBeDefined()
    const items = within(steps as HTMLElement).getAllByRole('listitem')
    const expected = [...generated.steps].sort((a, b) => a.priority - b.priority)
    expect(items).toHaveLength(expected.length)
    expected.forEach((step, i) => {
      expect(items[i]).toHaveTextContent(step.title)
      expect(items[i]).toHaveTextContent(/Area: (Savings|Spending|Investing|Debt)/)
    })
  })

  it('announces progress, moves focus to it, and keeps the previous plan visible during regeneration', async () => {
    await signInAsDemo()
    await insightsApi.generatePlan()
    const generation = holdGeneration()
    const { user } = renderInsights()
    await findPlan()

    await user.click(screen.getByRole('button', { name: 'Regenerate' }))

    // Announced from a status region that was already on the page, so screen readers reliably read it.
    expect(screen.getByText(STARTED)).toHaveAttribute('role', 'status')
    expect(screen.getByText('This usually takes a few seconds (up to 15).')).toBeInTheDocument()
    expect(screen.getByText('Your current plan stays below until the new one is ready.')).toBeInTheDocument()
    expect(screen.getByRole('timer')).toHaveTextContent('0 seconds elapsed')
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeDisabled()
    // The disabled Regenerate button can't hold focus, so it moves to the progress panel.
    await waitFor(() => expect(document.activeElement).toHaveTextContent('Analyzing your accounts…'))
    // The old plan is still readable while the new one is built.
    expect(screen.getByRole('article', { name: /financial plan from/i })).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('heading', { level: 2, name: 'Savings goal' })).toBeInTheDocument()

    await generation.release()

    await waitFor(() => expect(screen.queryByText('Analyzing your accounts…')).not.toBeInTheDocument())
    expect(await screen.findByText('Your new plan is ready.')).toBeInTheDocument()
    const article = screen.getByRole('article', { name: /financial plan from/i })
    expect(article).not.toHaveAttribute('aria-busy')
    await waitFor(() => expect(article).toHaveFocus())
  })

  it('picks an in-flight generation back up after the user leaves and returns, without starting a duplicate', async () => {
    await signInAsDemo()
    const generation = holdGeneration()
    const { user, router } = renderInsights()

    await user.click(await screen.findByRole('button', { name: 'Generate my plan' }))
    expect(screen.getByText('Analyzing your accounts…')).toBeInTheDocument()
    await waitFor(() => expect(document.activeElement).toHaveTextContent('Analyzing your accounts…'))

    await act(() => router.navigate('/budgets'))
    expect(await screen.findByText('Navigated away')).toBeInTheDocument()
    await act(() => router.navigate('/insights'))

    // Still generating: progress shows and there is no button to start a second run.
    expect(await screen.findByText('Analyzing your accounts…')).toBeInTheDocument()
    expect(screen.getByText(STARTED)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Generate my plan' })).not.toBeInTheDocument()
    expect(generation.spy).toHaveBeenCalledTimes(1)

    await generation.release()

    expect(await findPlan()).toBeInTheDocument()
    expect(await screen.findByText('Your new plan is ready.')).toBeInTheDocument()
    expect(generation.spy).toHaveBeenCalledTimes(1)
  })

  it('shows an outage alert with Retry when the AI is unavailable, and Retry works from the keyboard once it recovers (503 llm_unavailable)', async () => {
    await signInAsDemo()
    setFaults({ llmUnavailable: true })
    const { user } = renderInsights()

    await user.click(await screen.findByRole('button', { name: 'Generate my plan' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('The AI planner is temporarily unavailable')
    expect(alert).toHaveTextContent('Your account data is unaffected.')
    expect(alert).toHaveClass('bg-bad-soft', 'text-bad') // tone="bad", not a warning
    // The alert's Retry is the single next step, so the empty state's button steps aside.
    expect(screen.queryByRole('button', { name: 'Generate my plan' })).not.toBeInTheDocument()

    // The Generate button is gone, so focus lands on the alert and the next Tab reaches Retry.
    await waitFor(() => expect(document.activeElement).toContainElement(alert))
    await user.tab()
    expect(within(alert).getByRole('button', { name: 'Retry' })).toHaveFocus()

    setFaults({ llmUnavailable: false })
    await user.keyboard('{Enter}')

    expect(await screen.findByRole('heading', { level: 2, name: 'Savings goal' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('article', { name: /financial plan from/i })).toHaveFocus())
  })

  it('keeps the previous plan when regenerating fails, and moves focus from the progress panel to the alert', async () => {
    await signInAsDemo()
    await insightsApi.generatePlan()
    const generation = holdGeneration()
    const { user } = renderInsights()
    await findPlan()

    await user.click(screen.getByRole('button', { name: 'Regenerate' }))
    await waitFor(() => expect(document.activeElement).toHaveTextContent('Analyzing your accounts…'))

    setFaults({ llmUnavailable: true })
    await generation.release()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Your previous plan is still shown below.')
    expect(screen.getByRole('heading', { level: 2, name: 'Savings goal' })).toBeInTheDocument()
    // The progress panel that held focus is gone, so focus lands on the alert rather than the page body.
    await waitFor(() => expect(document.activeElement).toContainElement(alert))
  })

  it('guides an onboarded user with no linked accounts to link one (409 no_accounts)', async () => {
    await signInAsNewUser()
    await profileApi.update({ onboardingComplete: true, riskTolerance: 'moderate', goals: ['emergency_fund'] })
    const { user, router } = renderInsights()

    await user.click(await screen.findByRole('button', { name: 'Generate my plan' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Link an account first')
    expect(alert).toHaveTextContent('built only from your linked-account data')
    const link = within(alert).getByRole('link', { name: 'Link an account' })
    expect(link).toHaveAttribute('href', '/accounts')
    expect(within(alert).queryByRole('button', { name: /retry|try again/i })).not.toBeInTheDocument()

    await user.click(link)
    await waitFor(() => expect(router.state.location.pathname).toBe('/accounts'))
  })

  it('shows the server message for any other failure, with Try again', async () => {
    await signInAsDemo()
    vi.spyOn(insightsApi, 'generatePlan').mockRejectedValue(new ApiError(500, 'internal_error', 'The server hit a snag.'))
    const { user } = renderInsights()

    await user.click(await screen.findByRole('button', { name: 'Generate my plan' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('We couldn’t create your plan')
    expect(alert).toHaveTextContent('The server hit a snag.')
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('shows an error with a retry when the saved plan cannot be loaded, and recovers on Try again', async () => {
    await signInAsDemo()
    const getPlan = vi.spyOn(insightsApi, 'getPlan').mockRejectedValue(new ApiError(500, 'internal_error', 'The server hit a snag.'))
    const { user } = renderInsights()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('We couldn’t load your plan')

    getPlan.mockRestore()
    await user.click(within(alert).getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText(/don’t have a plan yet/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Generate my plan' })).toBeInTheDocument()
    expect(screen.queryByText('We couldn’t load your plan')).not.toBeInTheDocument()
  })

  it('rounds savings progress down until the goal is actually reached', async () => {
    await signInAsDemo()
    await servePlan((plan) => ({
      ...plan,
      savingsGoal: { ...plan.savingsGoal, currentCents: 99_600, targetCents: 100_000, monthlyContributionCents: 5_000 },
    }))
    renderInsights()

    const plan = await findPlan()
    expect(within(plan).getByText(/^99% of/)).toHaveTextContent('99% of $1,000 goal')
    expect(within(plan).getByRole('meter', { name: /Savings goal progress/ })).toHaveAttribute('aria-valuetext', '99%')
    expect(within(plan).queryByText(/already reached this goal/)).not.toBeInTheDocument()
  })

  describe('uses the profile answers the user shared (Scope FR19)', () => {
    it('puts the steps for the user’s goals first', async () => {
      await signInAsDemo()
      await profileApi.update({ goals: ['pay_off_debt'] })
      const { user } = renderInsights()

      await user.click(await screen.findByRole('button', { name: 'Generate my plan' }))

      const plan = await findPlan()
      const steps = within(plan).getAllByRole('list').find((list) => list.tagName === 'OL')
      const first = within(steps as HTMLElement).getAllByRole('listitem')[0]
      expect(first).toHaveTextContent('Keep paying your card in full each month')
      expect(first).toHaveTextContent('Area: Debt')
    })

    it('uses the monthly income the user entered, and says so in the summary', async () => {
      await signInAsDemo()
      await profileApi.update({ monthlyIncomeCents: 610_000 })
      const { user } = renderInsights()

      await user.click(await screen.findByRole('button', { name: 'Generate my plan' }))

      const summary = within(await findPlan()).getByRole('region', { name: 'Summary' })
      expect(summary).toHaveTextContent('You told us you take home about $6,100 a month, so this plan uses that instead of your deposits.')
    })

    it('leaves goals and the entered income out while “Use my profile in AI answers” is off', async () => {
      await signInAsDemo()
      await profileApi.update({ goals: ['pay_off_debt'], monthlyIncomeCents: 610_000 })
      await profileApi.updatePreferences({ aiUsesProfile: false })
      const { user } = renderInsights()

      await user.click(await screen.findByRole('button', { name: 'Generate my plan' }))

      const plan = await findPlan()
      expect(within(plan).getByRole('region', { name: 'Summary' })).toHaveTextContent(/Over the last 90 days you brought in about/)
      expect(within(plan).queryByText(/You told us/)).not.toBeInTheDocument()
      const steps = within(plan).getAllByRole('list').find((list) => list.tagName === 'OL')
      expect(within(steps as HTMLElement).getAllByRole('listitem')[0]).not.toHaveTextContent('Area: Debt')
    })
  })

  describe('when the profile changed after the plan was made', () => {
    it('says the risk tolerance is now different and suggests regenerating', async () => {
      await signInAsDemo()
      await insightsApi.generatePlan() // made with "moderate"
      await profileApi.update({ riskTolerance: 'aggressive' })
      renderInsights()

      const plan = await findPlan()
      // The field describes the plan's snapshot, not the profile today.
      expect(within(plan).getByText(/used in this plan:/)).toBeInTheDocument()
      expect(within(plan).getByText('Moderate')).toBeInTheDocument()
      expect(await within(plan).findByText('Your profile now says Aggressive. Regenerate your plan to update this comment.')).toBeInTheDocument()
    })

    it('says the next plan won’t use the risk tolerance once sharing is turned off', async () => {
      await signInAsDemo()
      await insightsApi.generatePlan()
      await profileApi.updatePreferences({ aiUsesProfile: false })
      renderInsights()

      const plan = await findPlan()
      expect(within(plan).getByText('Moderate')).toBeInTheDocument()
      expect(await within(plan).findByText(/since turned off “Use my profile in AI answers”/)).toBeInTheDocument()
      expect(within(plan).getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings')
    })

    it('adds no note while the plan still matches the profile', async () => {
      await signInAsDemo()
      await insightsApi.generatePlan()
      const { queryClient } = renderInsights()

      const plan = await findPlan()
      // Once the profile and preferences have loaded, a note would have had its chance to render.
      await waitFor(() => {
        expect(queryClient.getQueryState(qk.me)?.status).toBe('success')
        expect(queryClient.getQueryState(qk.preferences)?.status).toBe('success')
      })
      expect(within(plan).getByText('Moderate')).toBeInTheDocument()
      expect(within(plan).queryByText(/Your profile now says/)).not.toBeInTheDocument()
      expect(within(plan).queryByText(/since turned off/)).not.toBeInTheDocument()
    })
  })

  describe('when the plan left out risk tolerance', () => {
    it('points to Settings if the user turned off profile sharing for the AI', async () => {
      await signInAsDemo()
      await profileApi.updatePreferences({ aiUsesProfile: false })
      await insightsApi.generatePlan()
      renderInsights()

      const plan = await findPlan()
      expect(within(plan).getByText('Not included')).toBeInTheDocument()
      expect(await within(plan).findByText(/turned off “Use my profile in AI answers”/)).toBeInTheDocument()
      expect(within(plan).getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings')
      expect(within(plan).queryByText(/Add your risk tolerance/)).not.toBeInTheDocument()
    })

    it('suggests regenerating if sharing was turned back on after the plan was made', async () => {
      await signInAsDemo()
      await profileApi.updatePreferences({ aiUsesProfile: false })
      await insightsApi.generatePlan()
      await profileApi.updatePreferences({ aiUsesProfile: true })
      renderInsights()

      const plan = await findPlan()
      expect(await within(plan).findByText(/made before the AI could use your risk tolerance/)).toBeInTheDocument()
      expect(within(plan).queryByText(/Add your risk tolerance/)).not.toBeInTheDocument()
    })

    it('asks the user to add one only when their profile has none', async () => {
      await signInAsDemo()
      const saved = await insightsApi.generatePlan()
      await signInAsNewUser()
      vi.spyOn(insightsApi, 'getPlan').mockResolvedValue({ ...saved, investmentComment: { ...saved.investmentComment, riskTolerance: null } })
      renderInsights()

      const plan = await findPlan()
      expect(await within(plan).findByText(/Add your risk tolerance in/)).toBeInTheDocument()
      expect(within(plan).getByRole('link', { name: 'your profile' })).toHaveAttribute('href', '/profile')
    })
  })

  it('Download PDF opens the print dialog with a print header dated at print time (FR13)', async () => {
    await signInAsDemo()
    await insightsApi.generatePlan()
    // Simulate the page staying open past midnight: the clock moves on before the user prints.
    const later = new Date(Date.now() + 2 * 86_400_000)
    let printedHeader = ''
    const print = vi.spyOn(window, 'print').mockImplementation(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(later)
      try {
        window.dispatchEvent(new Event('beforeprint'))
        // What the PDF would show: the browser lays the page out right after beforeprint.
        printedHeader = screen.getByText(/Printed/).textContent ?? ''
      } finally {
        vi.useRealTimers()
      }
    })
    const { user } = renderInsights()
    await findPlan()

    await user.click(screen.getByRole('button', { name: 'Download PDF' }))

    expect(print).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Aura Economics')).toBeInTheDocument() // print-only header
    expect(printedHeader).toBe(`Financial plan · Printed ${formatDate(later)}`)
  })

  it('Ask a follow-up opens the assistant with a plan prefill', async () => {
    await signInAsDemo()
    await insightsApi.generatePlan()
    const { user, openAssistant } = renderInsights()
    await findPlan()

    await user.click(screen.getByRole('button', { name: 'Ask a follow-up' }))

    expect(openAssistant).toHaveBeenCalledWith('About my plan: ')
  })
})
