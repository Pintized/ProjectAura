import { act, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { insightsApi } from '@/api/insights'
import { setFaults } from '@/api/mock/faults'
import type { FinancialPlan } from '@/api/schemas'
import { renderApp, signInAsDemo } from '@/test/utils'

const PENDING = 'Analyzing your accounts… this can take up to 15 seconds'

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

/** The always-mounted status region that holds `text`. */
function statusContaining(text: string | RegExp) {
  const node = screen.getByText(text)
  const region = screen.getAllByRole('status').find((r) => r.contains(node))
  if (!region) throw new Error(`No status region contains ${String(text)}`)
  return region
}

describe('PlanSummaryCard shares the plan run with the plan page (UC-DASH-01 step 6, NFR-PERF-001)', () => {
  it('shows a run started on the plan page and can’t start a second one', async () => {
    await signInAsDemo()
    const generation = holdGeneration()
    const { user, router } = renderApp('/insights')

    await user.click(await screen.findByRole('button', { name: 'Generate my plan' }))
    await act(() => router.navigate('/dashboard'))

    // Progress is announced from the card's status region, and its Generate button is busy.
    expect(await screen.findByText(PENDING)).toBeInTheDocument()
    expect(statusContaining(PENDING)).toBeInTheDocument()
    const generate = screen.getByRole('button', { name: 'Generate my plan' })
    expect(generate).toBeDisabled()
    expect(generate).toHaveAttribute('aria-busy', 'true')
    await user.click(generate)
    expect(generation.spy).toHaveBeenCalledTimes(1)

    await generation.release()

    expect(await screen.findByRole('link', { name: 'See your full plan' })).toBeInTheDocument()
    expect(screen.getByText('Your plan is ready.')).toBeInTheDocument()
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
    expect(generation.spy).toHaveBeenCalledTimes(1)
  })

  it('picks its own run back up after the user leaves the dashboard and returns', async () => {
    await signInAsDemo()
    const generation = holdGeneration()
    const { user, router } = renderApp('/dashboard')

    await user.click(await screen.findByRole('button', { name: 'Generate my plan' }))
    expect(await screen.findByText(PENDING)).toBeInTheDocument()

    await act(() => router.navigate('/budgets'))
    await waitFor(() => expect(screen.queryByText(PENDING)).not.toBeInTheDocument())
    await act(() => router.navigate('/dashboard'))

    expect(await screen.findByText(PENDING)).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Generate my plan' })).toBeDisabled()
    expect(generation.spy).toHaveBeenCalledTimes(1)

    await generation.release()

    expect(await screen.findByRole('link', { name: 'See your full plan' })).toBeInTheDocument()
    expect(screen.getByText('Your plan is ready.')).toBeInTheDocument()
    expect(generation.spy).toHaveBeenCalledTimes(1)
  })

  it('with a saved plan, shows that a new one is on the way, then explains a failed update', async () => {
    await signInAsDemo()
    const saved = await insightsApi.generatePlan()
    const generation = holdGeneration()
    const { user, router } = renderApp('/insights')

    await user.click(await screen.findByRole('button', { name: 'Regenerate' }))
    await act(() => router.navigate('/dashboard'))

    expect(await screen.findByText(saved.summary)).toBeInTheDocument()
    expect(statusContaining(/Your current plan stays here until the new one is ready\./)).toHaveTextContent(PENDING)

    setFaults({ llmUnavailable: true })
    await generation.release()

    const title = await screen.findByText('We couldn’t update your plan')
    const alert = screen.getAllByRole('alert').find((a) => a.contains(title))
    expect(alert).toBeDefined()
    expect(alert).toHaveTextContent('Your current plan is still shown.')
    expect(screen.getByText(saved.summary)).toBeInTheDocument()
    expect(screen.queryByText(/Your current plan stays here/)).not.toBeInTheDocument()

    // Try again starts a fresh run from the dashboard.
    setFaults({ llmUnavailable: false })
    generation.spy.mockRestore()
    await user.click(within(alert as HTMLElement).getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Your plan is ready.')).toBeInTheDocument()
    expect(screen.queryByText('We couldn’t update your plan')).not.toBeInTheDocument()
    const next = await insightsApi.getPlan()
    expect(next.id).not.toBe(saved.id)
    expect(await screen.findByText(next.summary)).toBeInTheDocument()
  })
})
