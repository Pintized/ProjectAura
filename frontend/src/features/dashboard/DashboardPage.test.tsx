import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { accountsApi } from '@/api/accounts'
import { budgetsApi } from '@/api/budgets'
import { ApiError } from '@/api/http'
import { insightsApi } from '@/api/insights'
import { qk } from '@/api/keys'
import { setFaults } from '@/api/mock/faults'
import { profileApi } from '@/api/profile'
import { SUMMARY_RANGES, type SummaryRange } from '@/api/schemas'
import { summaryApi } from '@/api/summary'
import { transactionsApi } from '@/api/transactions'
import { categoryLabel } from '@/components/categoryMeta'
import { formatMoney } from '@/lib/format'
import { renderApp, signInAsDemo, signInAsNewUser } from '@/test/utils'
import { budgetAlertCopy } from './budgetAlertCopy'
import { TOP_CATEGORIES } from './spending'

const whole = (cents: number) => formatMoney(cents, { whole: true })

/** Sign in as the seeded demo user and open the dashboard once its balances have rendered. */
async function openDemoDashboard() {
  await signInAsDemo()
  const summary = await summaryApi.get('30d')
  const utils = renderApp('/dashboard')
  await screen.findByRole('region', { name: 'Your balances' })
  return { ...utils, summary }
}

const balances = () => screen.getByRole('region', { name: 'Your balances' })
const spendingRegion = () => screen.getByRole('region', { name: 'Spending and income' })
const serverError = () => new ApiError(500, 'server_error', 'The server had a problem.')

/** The alert (role="alert") that contains `text`. */
async function findAlert(text: string) {
  const title = await screen.findByText(text)
  const alert = screen.getAllByRole('alert').find((a) => a.contains(title))
  if (!alert) throw new Error(`No alert contains "${text}"`)
  return alert
}

describe('DashboardPage (UC-DASH-01)', () => {
  it('greets the user and shows net worth, cash, investments, and card debt', async () => {
    const { summary } = await openDemoDashboard()

    expect(screen.getByRole('heading', { level: 1, name: /, Jordan$/ })).toBeInTheDocument()
    const kpis = within(balances())
    expect(kpis.getByText(whole(summary.netWorthCents))).toBeInTheDocument()
    expect(kpis.getByText(whole(summary.cashCents))).toBeInTheDocument()
    expect(kpis.getByText(whole(summary.investmentsCents))).toBeInTheDocument()
    expect(kpis.getByText(whole(summary.debtCents))).toBeInTheDocument()
    expect(kpis.getByText('Owed on credit cards')).toBeInTheDocument()
    // Jargon is explained inline, and the trend is stated in words (not color alone).
    expect(kpis.getByRole('button', { name: 'Net worth' })).toBeInTheDocument()
    expect(kpis.getByText(/^(Up|Down) \$[\d,]+ since |^About the same as on /)).toBeInTheDocument()
  })

  it('renders the three charts, each with a table view', async () => {
    await openDemoDashboard()
    expect(screen.getByRole('heading', { level: 2, name: 'Net worth over time' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Income vs spending by month' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: 'Spending by category' })).toBeInTheDocument()
    // The range filter and its totals sit under their own heading, not under the cash-flow chart's.
    expect(within(spendingRegion()).getByRole('heading', { level: 2, name: 'Spending and income' })).toBeInTheDocument()
    expect(within(spendingRegion()).getByRole('radiogroup', { name: 'Time range' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Table view / })).toHaveLength(3)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('switches the spending range and keeps the radio selection in sync', async () => {
    const { user, summary } = await openDemoDashboard()
    const year = await summaryApi.get('12m')

    const spending = screen.getByRole('region', { name: 'Spending and income' })
    expect(within(spending).getByText(`${whole(summary.spendingCents)} spent in the last 30 days`)).toBeInTheDocument()
    expect(within(spending).getByRole('radio', { name: 'Last 30 days' })).toBeChecked()

    await user.click(within(spending).getByRole('radio', { name: 'Last 12 months' }))

    expect(within(spending).getByRole('radio', { name: 'Last 12 months' })).toBeChecked()
    expect(within(spending).getByRole('radio', { name: 'Last 30 days' })).not.toBeChecked()
    expect(await within(spending).findByText(`${whole(year.spendingCents)} spent in the last 12 months`)).toBeInTheDocument()
    expect(within(spending).getByText(whole(year.incomeCents))).toBeInTheDocument()

    // The table twin shows the same total.
    await user.click(within(spending).getByRole('button', { name: /^Table view/ }))
    const table = within(spending).getByRole('table', { name: 'Spending by category in the last 12 months' })
    expect(within(within(table).getByRole('rowheader', { name: 'Total' }).closest('tr') as HTMLElement).getByText(whole(year.spendingCents))).toBeInTheDocument()
  })

  it('moves the range selection with the arrow keys', async () => {
    const { user } = await openDemoDashboard()
    const spending = screen.getByRole('region', { name: 'Spending and income' })
    await user.click(within(spending).getByRole('radio', { name: 'Last 30 days' }))
    // Hold the key as a person would: Radix moves focus on the next tick and selects while the arrow is down.
    await user.keyboard('{ArrowRight>}')
    await waitFor(() => expect(within(spending).getByRole('radio', { name: 'Last 90 days' })).toBeChecked())
    await user.keyboard('{/ArrowRight}')
    expect(within(spending).getByRole('radio', { name: 'Last 90 days' })).toHaveFocus()
    expect(await within(spending).findByText(/spent in the last 90 days$/)).toBeInTheDocument()
  })

  it('names each spending category, and folds only two or more leftovers (never as "Other")', async () => {
    const { user, summary } = await openDemoDashboard()
    const spent = summary.spendingByCategory.filter((r) => r.amountCents > 0)
    const chart = within(spendingRegion()).getByRole('list', { name: 'Spending by category in the last 30 days' })

    // A single leftover keeps its own name (the demo's 30-day view has 8 categories).
    const expected = spent.length <= TOP_CATEGORIES + 1 ? spent.map((r) => categoryLabel(r.category)) : [`${spent.length - TOP_CATEGORIES} more categories`]
    for (const label of expected) expect(within(chart).getByText(label)).toBeInTheDocument()
    if (!spent.some((r) => r.category === 'other')) expect(within(chart).queryByText('Other')).not.toBeInTheDocument()

    // The table twin uses the same words.
    await user.click(within(spendingRegion()).getByRole('button', { name: /^Table view/ }))
    const table = within(spendingRegion()).getByRole('table', { name: 'Spending by category in the last 30 days' })
    for (const label of expected) expect(within(table).getByRole('rowheader', { name: new RegExp(`^${label}`) })).toBeInTheDocument()
  })

  it('keeps balances and the range filter when one range fails to load, so the user can go back or retry', async () => {
    await signInAsDemo()
    const realGet = summaryApi.get
    const get = vi.spyOn(summaryApi, 'get').mockImplementation((range?: SummaryRange) => (range === '12m' ? Promise.reject(serverError()) : realGet(range)))
    const summary = await realGet('30d')
    const year = await realGet('12m')
    const { user } = renderApp('/dashboard')
    await screen.findByRole('region', { name: 'Your balances' })
    const spending = within(spendingRegion())

    await user.click(spending.getByRole('radio', { name: 'Last 12 months' }))

    const alert = within(await spending.findByRole('alert'))
    expect(alert.getByText('We couldn’t load spending in the last 12 months')).toBeInTheDocument()
    expect(alert.getByText('The server had a problem.')).toBeInTheDocument()
    // Nothing that is independent of the range disappears.
    expect(within(balances()).getByText(whole(summary.netWorthCents))).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Net worth over time' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Income vs spending by month' })).toBeInTheDocument()
    expect(screen.queryByText('We couldn’t load your balances')).not.toBeInTheDocument()
    expect(spending.getByRole('radio', { name: 'Last 12 months' })).toBeChecked()

    // Going back to a range that works recovers without a reload.
    await user.click(spending.getByRole('radio', { name: 'Last 30 days' }))
    expect(await spending.findByText(`${whole(summary.spendingCents)} spent in the last 30 days`)).toBeInTheDocument()
    expect(spending.queryByRole('alert')).not.toBeInTheDocument()

    // And the failed range can be retried once the server recovers.
    await user.click(spending.getByRole('radio', { name: 'Last 12 months' }))
    const again = within(await spending.findByRole('alert'))
    get.mockImplementation(realGet)
    await user.click(again.getByRole('button', { name: 'Try again' }))
    expect(await spending.findByText(`${whole(year.spendingCents)} spent in the last 12 months`)).toBeInTheDocument()
    expect(spending.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('lists the five most recent transactions with a link to all of them', async () => {
    await signInAsDemo()
    const latest = await transactionsApi.list({ pageSize: 5 })
    renderApp('/dashboard')
    const recent = await screen.findByRole('region', { name: 'Recent transactions' })
    const rows = await within(recent).findAllByRole('listitem')
    expect(rows).toHaveLength(5)
    latest.items.forEach((t, i) => {
      const row = within(rows[i] as HTMLElement)
      expect(row.getByText(t.merchantName ?? t.description)).toBeInTheDocument()
      expect(row.getByText(formatMoney(t.amountCents, { signed: true }))).toBeInTheDocument()
    })
    expect(within(recent).getByRole('link', { name: 'View all transactions' })).toHaveAttribute('href', '/transactions')
  })

  it('shows a retryable error for the balances while the rest of the dashboard still works', async () => {
    await signInAsDemo()
    const realGet = summaryApi.get
    const get = vi.spyOn(summaryApi, 'get').mockRejectedValue(serverError())
    const { user } = renderApp('/dashboard')

    const alert = within(await findAlert('We couldn’t load your balances'))
    expect(alert.getByText('The server had a problem.')).toBeInTheDocument()
    expect(await screen.findByRole('region', { name: 'Recent transactions' })).toBeInTheDocument()
    // The range filter stays available.
    expect(within(spendingRegion()).getAllByRole('radio')).toHaveLength(SUMMARY_RANGES.length)

    get.mockImplementation(realGet)
    await user.click(alert.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('region', { name: 'Your balances' })).toBeInTheDocument()
    expect(screen.queryByText('We couldn’t load your balances')).not.toBeInTheDocument()
    expect(await within(spendingRegion()).findByText(/spent in the last 30 days$/)).toBeInTheDocument()
  })

  it('shows an empty state that points to linking for an onboarded user with no accounts', async () => {
    await signInAsNewUser()
    await profileApi.update({ onboardingComplete: true, riskTolerance: 'moderate', goals: ['emergency_fund'] })
    renderApp('/dashboard')

    expect(await screen.findByText('Link your first account')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Link an account' })).toHaveAttribute('href', '/accounts')
    expect(screen.getByRole('button', { name: 'read-only access' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: /, Taylor$/ })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Your balances' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument()
  })
})

describe('refresh (Scope FR3, NFR-REL-001)', () => {
  it('confirms a successful refresh politely', async () => {
    const { user } = await openDemoDashboard()
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(await screen.findByText('Your accounts are up to date.')).toBeInTheDocument()
    expect(screen.queryByText('Showing your last successful update')).not.toBeInTheDocument()
  })

  it('shows the stale-data banner and keeps last-known-good data when the bank is unreachable (alt 4a)', async () => {
    const { user, summary } = await openDemoDashboard()
    setFaults({ aggregatorDown: true })

    await user.click(screen.getByRole('button', { name: 'Refresh' }))

    expect(await screen.findByText('Showing your last successful update')).toBeInTheDocument()
    expect(await screen.findByText(/^Last successful update/)).toBeInTheDocument()
    expect(within(balances()).getByText(whole(summary.netWorthCents))).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: 'Spending by category' })).toBeInTheDocument()
    expect(screen.queryByText('Your accounts are up to date.')).not.toBeInTheDocument()

    // Retrying from the banner works once the bank is reachable again.
    setFaults({ aggregatorDown: false })
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Your accounts are up to date.')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Showing your last successful update')).not.toBeInTheDocument())
  })

  it('explains any other refresh failure without claiming the bank is down', async () => {
    await signInAsDemo()
    const summary = await summaryApi.get('30d')
    vi.spyOn(accountsApi, 'refresh').mockRejectedValue(serverError())
    const { user } = renderApp('/dashboard')
    await screen.findByRole('region', { name: 'Your balances' })

    await user.click(screen.getByRole('button', { name: 'Refresh' }))

    const alert = within(await findAlert('We couldn’t refresh your accounts'))
    expect(alert.getByText('The server had a problem.')).toBeInTheDocument()
    expect(screen.queryByText('Showing your last successful update')).not.toBeInTheDocument()
    expect(screen.queryByText('Your accounts are up to date.')).not.toBeInTheDocument()
    expect(within(balances()).getByText(whole(summary.netWorthCents))).toBeInTheDocument()
  })

  it('shows the stale-data banner on load when the data is already last-known-good', async () => {
    await signInAsDemo()
    setFaults({ aggregatorDown: true })
    await expect(accountsApi.refresh()).rejects.toMatchObject({ code: 'aggregator_unavailable' })
    const summary = await summaryApi.get('30d')
    expect(summary.stale).toBe(true)

    renderApp('/dashboard')

    expect(await screen.findByText('Showing your last successful update')).toBeInTheDocument()
    expect(screen.getByText(/^Last successful update/)).toBeInTheDocument()
    expect(within(balances()).getByText(whole(summary.netWorthCents))).toBeInTheDocument()
    expect(screen.queryByText('We couldn’t refresh your accounts')).not.toBeInTheDocument()
  })
})

describe('budget alerts (UC-BUD-01)', () => {
  it('shows the seeded warning budget with a link to budgets', async () => {
    await signInAsDemo()
    const warning = (await budgetsApi.list()).items.find((b) => b.level === 'warning')
    if (!warning) throw new Error('The demo seed should include a budget in the warning state')
    renderApp('/dashboard')

    const alerts = await screen.findByRole('region', { name: 'Budget alerts' })
    const label = categoryLabel(warning.category)
    const item = within(alerts)
      .getAllByRole('listitem')
      .find((li) => within(li).queryByText(label))
    expect(item).toBeDefined()
    const alert = within(item as HTMLElement)
    expect(alert.getByText('Close to limit')).toBeInTheDocument()
    expect(alert.getByRole('alert')).toBeInTheDocument()
    expect(alert.getByRole('link', { name: `Review ${label} budget` })).toHaveAttribute('href', '/budgets')
  })

  it('shows an over-budget alert for a category past its limit', async () => {
    await signInAsDemo()
    const target = (await budgetsApi.list()).items.filter((b) => b.level !== 'exceeded').sort((a, b) => b.spentCents - a.spentCents)[0]
    if (!target || target.spentCents < 200) throw new Error('The demo seed should include spending against a budget')
    const over = await budgetsApi.update(target.id, { limitCents: Math.floor(target.spentCents / 2) })
    expect(over.level).toBe('exceeded')
    renderApp('/dashboard')

    const alerts = await screen.findByRole('region', { name: 'Budget alerts' })
    const label = categoryLabel(over.category)
    const item = within(alerts)
      .getAllByRole('listitem')
      .find((li) => within(li).queryByText(label))
    expect(item).toBeDefined()
    const alert = within(item as HTMLElement)
    expect(alert.getByText('Over budget')).toBeInTheDocument()
    expect(alert.getByText(budgetAlertCopy(over).detail, { exact: false })).toBeInTheDocument()
    expect(alert.getByText(/ over your \$[\d,.]+ budget this month\.$/)).toBeInTheDocument()
    expect(alert.getByRole('alert')).toBeInTheDocument()
    expect(alert.getByRole('link', { name: `Review ${label} budget` })).toHaveAttribute('href', '/budgets')
  })

  it('hides alerts when the user turned them off', async () => {
    await signInAsDemo()
    await profileApi.updatePreferences({ budgetAlertsEnabled: false })
    const { queryClient } = renderApp('/dashboard')
    await screen.findByRole('region', { name: 'Your balances' })
    await waitFor(() => {
      expect(queryClient.getQueryState(qk.preferences)?.status).toBe('success')
      expect(queryClient.getQueryState(qk.budgets())?.status).toBe('success')
    })
    expect(screen.queryByRole('region', { name: 'Budget alerts' })).not.toBeInTheDocument()
    expect(screen.queryByText('Close to limit')).not.toBeInTheDocument()
  })
})

describe('AI plan summary (UC-DASH-01 step 6, G-02, FR14)', () => {
  it('generates a plan from the dashboard and shows its summary, top steps, and disclaimer', async () => {
    const { user } = await openDemoDashboard()

    await user.click(await screen.findByRole('button', { name: 'Generate my plan' }))

    expect(await screen.findByRole('link', { name: 'See your full plan' })).toHaveAttribute('href', '/insights')
    const plan = await insightsApi.getPlan()
    expect(screen.getByText(plan.summary)).toBeInTheDocument()
    expect(screen.getByText(plan.disclaimer)).toBeInTheDocument()
    expect(screen.getByText('AI-generated')).toBeInTheDocument()
    const top = [...plan.steps].sort((a, b) => a.priority - b.priority).slice(0, 3)
    for (const step of top) expect(screen.getByText(step.title)).toBeInTheDocument()
    expect(screen.getByText('Your plan is ready.')).toBeInTheDocument()
  })

  it('tells the user generation can take a while, then announces the result (NFR-PERF-001)', async () => {
    const { user } = await openDemoDashboard()
    // Hold the request open so the pending state can be observed, then let the real call finish.
    const realGenerate = insightsApi.generatePlan
    let finish = () => {}
    vi.spyOn(insightsApi, 'generatePlan').mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          finish = () => void realGenerate().then(resolve, reject)
        }),
    )

    await user.click(await screen.findByRole('button', { name: 'Generate my plan' }))

    const pending = await screen.findByText('Analyzing your accounts… this can take up to 15 seconds')
    expect(screen.getAllByRole('status').some((region) => region.contains(pending))).toBe(true)
    expect(screen.getByRole('button', { name: 'Generate my plan' })).toBeDisabled()

    finish()
    expect(await screen.findByRole('link', { name: 'See your full plan' })).toBeInTheDocument()
    expect(screen.queryByText('Analyzing your accounts… this can take up to 15 seconds')).not.toBeInTheDocument()
  })

  it('shows a retryable error when the saved plan can’t be loaded', async () => {
    await signInAsDemo()
    const realGetPlan = insightsApi.getPlan
    const getPlan = vi.spyOn(insightsApi, 'getPlan').mockRejectedValue(serverError())
    const { user } = renderApp('/dashboard')

    const alert = within(await findAlert('We couldn’t load your plan'))
    expect(alert.getByText('The server had a problem.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Generate my plan' })).not.toBeInTheDocument()

    getPlan.mockImplementation(realGetPlan)
    await user.click(alert.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: 'Generate my plan' })).toBeInTheDocument()
    expect(screen.queryByText('We couldn’t load your plan')).not.toBeInTheDocument()
  })

  it('shows a saved plan without regenerating it', async () => {
    await signInAsDemo()
    const plan = await insightsApi.generatePlan()
    renderApp('/dashboard')
    expect(await screen.findByText(plan.summary)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Generate my plan' })).not.toBeInTheDocument()
  })

  it('shows an error with a retry when the AI is unavailable', async () => {
    const { user } = await openDemoDashboard()
    setFaults({ llmUnavailable: true })

    await user.click(await screen.findByRole('button', { name: 'Generate my plan' }))

    const title = await screen.findByText('We couldn’t create your plan')
    const alert = screen.getAllByRole('alert').find((a) => a.contains(title))
    expect(alert).toBeDefined()
    expect(within(alert as HTMLElement).getByText('The AI assistant is temporarily unavailable. Please try again.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'See your full plan' })).not.toBeInTheDocument()

    setFaults({ llmUnavailable: false })
    await user.click(within(alert as HTMLElement).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('link', { name: 'See your full plan' })).toBeInTheDocument()
  })
})
