import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it } from 'vitest'
import { accountsApi } from '@/api/accounts'
import { budgetsApi } from '@/api/budgets'
import { commit, getDb } from '@/api/mock/db'
import { setFaults } from '@/api/mock/faults'
import { server } from '@/api/mock/node'
import { profileApi } from '@/api/profile'
import type { BudgetStatus } from '@/api/schemas'
import { summaryApi } from '@/api/summary'
import { categoryLabel } from '@/components/categoryMeta'
import { AI_DISCLAIMER } from '@/lib/constants'
import { formatMonth } from '@/lib/format'
import { renderWithProviders, signInAsDemo, signInAsNewUser } from '@/test/utils'
import BudgetsPage from './BudgetsPage'
import { BUDGET_MIN_MESSAGE, availableCategories, centsToDollarInput, suggestBudgets } from './budgetForm'

function renderPage() {
  return renderWithProviders(<BudgetsPage />, { path: '/budgets' })
}

const findCard = (category: BudgetStatus['category']) => screen.findByRole('article', { name: categoryLabel(category) })

async function seededBudget(level: BudgetStatus['level']): Promise<BudgetStatus> {
  const budget = (await budgetsApi.list()).items.find((b) => b.level === level)
  if (!budget) throw new Error(`The demo seed has no "${level}" budget`)
  return budget
}

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

/** Records every POST /budgets that reaches the (mock) network. */
function trackBudgetPosts() {
  const posts: string[] = []
  const listener = ({ request }: { request: Request }) => {
    if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/budgets')) posts.push(request.url)
  }
  server.events.on('request:start', listener)
  cleanups.push(() => server.events.removeListener('request:start', listener))
  return posts
}

/**
 * Holds GET /me/preferences until `release()` is called, like a slow network where the budgets
 * arrive first. The held request then falls through to the real mock handler.
 */
function holdPreferences() {
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = () => resolve()
  })
  server.use(
    http.get('*/api/v1/me/preferences', async () => {
      await gate
    }),
  )
  cleanups.push(() => release())
  return () => release()
}

/** Serve exactly these budgets, to pin ratios that the seeded spending can't hit exactly. */
async function serveBudgets(items: ReadonlyArray<Pick<BudgetStatus, 'category' | 'spentCents' | 'limitCents' | 'level'>>) {
  const { month } = await budgetsApi.list()
  const createdAt = new Date().toISOString()
  server.use(
    http.get('*/api/v1/budgets', () =>
      HttpResponse.json({
        month,
        items: items.map((b, i) => ({ ...b, id: `bud_fixed_${i}`, month, ratio: b.spentCents / b.limitCents, recommendation: null, createdAt })),
      }),
    ),
  )
}

/** Put the demo user's accounts at one institution into a status, the way the real backend would report it. */
async function setInstitutionStatus(institutionName: string, status: 'ok' | 'stale' | 'error') {
  const db = await getDb()
  for (const account of db.accounts) if (account.institutionName === institutionName) account.status = status
  commit(db)
}

/** The alert (role="alert") that contains `text`. */
async function findAlert(text: string) {
  const title = await screen.findByText(text)
  const alert = screen.getAllByRole('alert').find((a) => a.contains(title))
  if (!alert) throw new Error(`No alert contains "${text}"`)
  return alert
}

const serverError = () => HttpResponse.json({ error: { code: 'internal_error', message: 'Something went wrong on our end.' } }, { status: 500 })

describe('BudgetsPage (UC-BUD-01)', () => {
  it('shows every budget with a meter, spent vs limit, status, and days left', async () => {
    await signInAsDemo()
    const { items, month } = await budgetsApi.list()
    renderPage()

    expect(await screen.findByRole('heading', { level: 1, name: 'Budgets' })).toBeInTheDocument()
    expect(screen.getByText(new RegExp(`Monthly spending limits for ${formatMonth(month)}`))).toBeInTheDocument()
    await findCard(items[0]?.category ?? 'groceries')
    expect(screen.getAllByRole('article')).toHaveLength(items.length)

    const statusText = { ok: 'On track', warning: 'Close to limit', exceeded: 'Over budget' } as const
    for (const budget of items) {
      const card = screen.getByRole('article', { name: categoryLabel(budget.category) })
      expect(within(card).getByRole('meter', { name: `${categoryLabel(budget.category)} budget used` })).toBeInTheDocument()
      expect(within(card).getByText(statusText[budget.level])).toBeInTheDocument()
      expect(within(card).getByText(/^\s*of \$[\d,.]+ spent$/)).toBeInTheDocument()
      expect(within(card).getByText(/ (left|over)$/)).toBeInTheDocument()
      // Anchored: the AI tip on warning/exceeded cards can mention the days left too.
      expect(within(card).getByText(/^(\d+ days? left this month|Last day of the month)$/)).toBeInTheDocument()
    }
    // Summary row: total budgeted vs total spent.
    expect(screen.getByText('Total budgeted')).toBeInTheDocument()
    expect(screen.getByText('Spent in budgeted categories')).toBeInTheDocument()
  })

  it('shows "Close to limit" and the AI recommendation with its disclaimer for the seeded warning budget', async () => {
    await signInAsDemo()
    const warning = await seededBudget('warning')
    if (!warning.recommendation) throw new Error('Expected the seeded warning budget to carry an AI tip')
    renderPage()

    const card = await findCard(warning.category)
    expect(within(card).getByText('Close to limit')).toBeInTheDocument()
    // The tip waits for preferences (alerts on or off), which can arrive after the budgets.
    expect(await within(card).findByText(warning.recommendation.text)).toBeInTheDocument()
    expect(within(card).getByText('AI-generated')).toBeInTheDocument()
    expect(within(card).getByText(warning.recommendation.disclaimer)).toBeInTheDocument()
    expect(warning.recommendation.disclaimer).toBe(AI_DISCLAIMER)
  })

  it('shows a neutral note instead of the tip when AI is unavailable', async () => {
    setFaults({ llmUnavailable: true })
    await signInAsDemo()
    const warning = await seededBudget('warning')
    expect(warning.recommendation).toBeNull()
    renderPage()

    const card = await findCard(warning.category)
    expect(within(card).getByText('Close to limit')).toBeInTheDocument()
    expect(await within(card).findByText('AI tip unavailable right now.')).toBeInTheDocument()
    expect(within(card).queryByText('AI-generated')).not.toBeInTheDocument()
  })

  it('keeps status badges but hides alert panels when budget alerts are turned off', async () => {
    await signInAsDemo()
    await profileApi.updatePreferences({ budgetAlertsEnabled: false })
    const warning = await seededBudget('warning')
    renderPage()

    const card = await findCard(warning.category)
    expect(within(card).getByText('Close to limit')).toBeInTheDocument()
    expect(screen.queryByText('AI-generated')).not.toBeInTheDocument()
    expect(screen.queryByText('AI tip unavailable right now.')).not.toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Turn alerts on in Settings' })).toHaveAttribute('href', '/settings')
    // Underlined at rest, so the link doesn't rely on color alone (NFR-ACC-001).
    expect(screen.getByRole('link', { name: 'Turn alerts on in Settings' })).toHaveClass('underline')
    expect(screen.queryByText('AI-generated')).not.toBeInTheDocument()
  })

  it('never flashes AI tips while preferences load when alerts are off', async () => {
    await signInAsDemo()
    await profileApi.updatePreferences({ budgetAlertsEnabled: false })
    const warning = await seededBudget('warning')
    const release = holdPreferences()
    renderPage()

    // Budgets are in, preferences aren't: no tip, and no "alerts are off" note yet either.
    const card = await findCard(warning.category)
    expect(within(card).getByText('Close to limit')).toBeInTheDocument()
    expect(screen.queryByText('AI-generated')).not.toBeInTheDocument()
    expect(screen.queryByText('AI tip unavailable right now.')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Turn alerts on in Settings' })).not.toBeInTheDocument()

    release()
    expect(await screen.findByRole('link', { name: 'Turn alerts on in Settings' })).toBeInTheDocument()
    expect(screen.queryByText('AI-generated')).not.toBeInTheDocument()
  })

  it('shows the AI tip once preferences confirm alerts are on', async () => {
    await signInAsDemo()
    const warning = await seededBudget('warning')
    const release = holdPreferences()
    renderPage()

    const card = await findCard(warning.category)
    expect(within(card).queryByText('AI-generated')).not.toBeInTheDocument()

    release()
    expect(await within(card).findByText('AI-generated')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Turn alerts on in Settings' })).not.toBeInTheDocument()
  })

  it('falls back to showing AI tips if preferences fail to load', async () => {
    await signInAsDemo()
    const warning = await seededBudget('warning')
    server.use(http.get('*/api/v1/me/preferences', serverError))
    renderPage()

    expect(await within(await findCard(warning.category)).findByText('AI-generated')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Turn alerts on in Settings' })).not.toBeInTheDocument()
  })

  describe('FR-BUD-003 / alt flow 2a: amount must be greater than $0', () => {
    it.each(['0', '-5'])('rejects %s, keeps the dialog open with the input, and creates nothing', async (amount) => {
      await signInAsDemo()
      const before = (await budgetsApi.list()).items
      const posts = trackBudgetPosts()
      const { user } = renderPage()
      await findCard(before[0]?.category ?? 'groceries')

      await user.click(screen.getByRole('button', { name: 'New budget' }))
      const dialog = await screen.findByRole('dialog', { name: 'New budget' })
      await user.selectOptions(within(dialog).getByLabelText('Category'), 'Travel')
      await user.type(within(dialog).getByLabelText('Monthly limit'), amount)
      await user.click(within(dialog).getByRole('button', { name: 'Create budget' }))

      expect(await within(dialog).findByText(BUDGET_MIN_MESSAGE)).toBeInTheDocument()
      // Still in the input state, with the user's values kept for correction.
      expect(screen.getByRole('dialog', { name: 'New budget' })).toBeInTheDocument()
      expect(within(dialog).getByLabelText('Monthly limit')).toHaveValue(amount)
      expect(within(dialog).getByLabelText('Monthly limit')).toHaveAttribute('aria-invalid', 'true')
      expect(within(dialog).getByLabelText('Category')).toHaveValue('travel')
      // Nothing was sent, and nothing was created.
      expect(posts).toHaveLength(0)
      // The modal hides the page from the accessibility tree, so count hidden cards too.
      expect(screen.getAllByRole('article', { hidden: true })).toHaveLength(before.length)
      expect((await budgetsApi.list()).items).toHaveLength(before.length)
    })
  })

  it('creates a budget and shows its card with a meter', async () => {
    await signInAsDemo()
    const { user } = renderPage()
    await screen.findAllByRole('article')
    expect(screen.queryByRole('article', { name: 'Travel' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'New budget' }))
    const dialog = await screen.findByRole('dialog', { name: 'New budget' })
    // Categories that already have a budget aren't offered.
    expect(within(dialog).queryByRole('option', { name: 'Dining out' })).not.toBeInTheDocument()
    await user.selectOptions(within(dialog).getByLabelText('Category'), 'Travel')
    await user.type(within(dialog).getByLabelText('Monthly limit'), '1,250.50')
    await user.click(within(dialog).getByRole('button', { name: 'Create budget' }))

    const card = await findCard('travel')
    expect(within(card).getByRole('meter', { name: 'Travel budget used' })).toBeInTheDocument()
    expect(within(card).getByText(/of \$1,250\.50 spent/)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText('Travel budget created.')).toBeInTheDocument()
  })

  it('maps a server duplicate-category error (409 budget_exists) onto the category field', async () => {
    await signInAsDemo()
    const { user } = renderPage()
    await screen.findAllByRole('article')
    // Another tab creates a Travel budget after this page loaded, so the form still offers it.
    await budgetsApi.create({ category: 'travel', limitCents: 5000 })

    await user.click(screen.getByRole('button', { name: 'New budget' }))
    const dialog = await screen.findByRole('dialog', { name: 'New budget' })
    await user.selectOptions(within(dialog).getByLabelText('Category'), 'Travel')
    await user.type(within(dialog).getByLabelText('Monthly limit'), '100')
    await user.click(within(dialog).getByRole('button', { name: 'Create budget' }))

    expect(await within(dialog).findByText('You already have a budget for this category. Edit it instead.')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Category')).toHaveAttribute('aria-invalid', 'true')
    expect(within(dialog).getByLabelText('Monthly limit')).toHaveValue('100')
    expect(screen.getByRole('dialog', { name: 'New budget' })).toBeInTheDocument()

    // Closing refreshes the list, so the budget created elsewhere now shows up.
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(within(await findCard('travel')).getByText(/of \$50\.00 spent/)).toBeInTheDocument()
  })

  it('shows a server error in the dialog and keeps the input', async () => {
    await signInAsDemo()
    server.use(http.post('*/api/v1/budgets', serverError))
    const { user } = renderPage()
    await screen.findAllByRole('article')

    await user.click(screen.getByRole('button', { name: 'New budget' }))
    const dialog = await screen.findByRole('dialog', { name: 'New budget' })
    await user.selectOptions(within(dialog).getByLabelText('Category'), 'Travel')
    await user.type(within(dialog).getByLabelText('Monthly limit'), '200')
    await user.click(within(dialog).getByRole('button', { name: 'Create budget' }))

    expect(await within(dialog).findByText('Something went wrong on our end.')).toBeInTheDocument()
    expect(within(dialog).getByText('We couldn’t create this budget')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Monthly limit')).toHaveValue('200')
  })

  it('explains in the dialog when every spending category already has a budget', async () => {
    await signInAsDemo()
    const { items } = await budgetsApi.list()
    for (const category of availableCategories(items.map((b) => b.category))) {
      await budgetsApi.create({ category, limitCents: 10_000 })
    }
    const { user } = renderPage()
    await screen.findAllByRole('article')

    await user.click(screen.getByRole('button', { name: 'New budget' }))
    const dialog = await screen.findByRole('dialog', { name: 'New budget' })
    const category = within(dialog).getByLabelText('Category')
    expect(category).toHaveAccessibleDescription(/Every spending category already has a budget/)
    expect(category).toBeDisabled()
    expect(within(category).getAllByRole('option')).toHaveLength(1) // only the placeholder
    expect(within(dialog).getByLabelText('Monthly limit')).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: 'Create budget' })).toBeDisabled()
  })

  it('edits a limit and updates the card', async () => {
    await signInAsDemo()
    const budget = await seededBudget('ok')
    const label = categoryLabel(budget.category)
    const { user } = renderPage()

    await user.click(within(await findCard(budget.category)).getByRole('button', { name: `Edit limit for ${label}` }))
    const dialog = await screen.findByRole('dialog', { name: `Edit ${label} budget` })
    const amount = within(dialog).getByLabelText('Monthly limit')
    expect(amount).toHaveValue(centsToDollarInput(budget.limitCents))
    await user.clear(amount)
    await user.type(amount, '9999')
    await user.click(within(dialog).getByRole('button', { name: 'Save limit' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(within(await findCard(budget.category)).getByText(/of \$9,999\.00 spent/)).toBeInTheDocument()
    expect(screen.getByText(`${label} limit is now $9,999.00.`)).toBeInTheDocument()
    // Focus returns to the control that opened the dialog.
    await waitFor(() => expect(screen.getByRole('button', { name: `Edit limit for ${label}` })).toHaveFocus())
  })

  it('validates an edited limit too', async () => {
    await signInAsDemo()
    const budget = await seededBudget('ok')
    const label = categoryLabel(budget.category)
    const { user } = renderPage()

    await user.click(within(await findCard(budget.category)).getByRole('button', { name: `Edit limit for ${label}` }))
    const dialog = await screen.findByRole('dialog', { name: `Edit ${label} budget` })
    await user.clear(within(dialog).getByLabelText('Monthly limit'))
    await user.type(within(dialog).getByLabelText('Monthly limit'), '0')
    await user.click(within(dialog).getByRole('button', { name: 'Save limit' }))

    expect(await within(dialog).findByText(BUDGET_MIN_MESSAGE)).toBeInTheDocument()
    expect((await budgetsApi.list()).items.find((b) => b.id === budget.id)?.limitCents).toBe(budget.limitCents)
  })

  it('keeps the edit dialog open with the typed limit when saving fails', async () => {
    await signInAsDemo()
    const budget = await seededBudget('ok')
    const label = categoryLabel(budget.category)
    server.use(http.patch('*/api/v1/budgets/:id', serverError))
    const { user } = renderPage()

    await user.click(within(await findCard(budget.category)).getByRole('button', { name: `Edit limit for ${label}` }))
    const dialog = await screen.findByRole('dialog', { name: `Edit ${label} budget` })
    await user.clear(within(dialog).getByLabelText('Monthly limit'))
    await user.type(within(dialog).getByLabelText('Monthly limit'), '450')
    await user.click(within(dialog).getByRole('button', { name: 'Save limit' }))

    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('We couldn’t save this limit')
    expect(alert).toHaveTextContent('Something went wrong on our end.')
    expect(screen.getByRole('dialog', { name: `Edit ${label} budget` })).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Monthly limit')).toHaveValue('450')
    expect(within(dialog).getByRole('button', { name: 'Save limit' })).toBeEnabled()
    expect((await budgetsApi.list()).items.find((b) => b.id === budget.id)?.limitCents).toBe(budget.limitCents)
  })

  it('explains when the budget being edited was already deleted elsewhere, and refreshes the list', async () => {
    await signInAsDemo()
    const budget = await seededBudget('ok')
    const label = categoryLabel(budget.category)
    const { user } = renderPage()
    const card = await findCard(budget.category)
    // Another tab deletes it after this page loaded, so the card is stale.
    await budgetsApi.remove(budget.id)

    await user.click(within(card).getByRole('button', { name: `Edit limit for ${label}` }))
    const dialog = await screen.findByRole('dialog', { name: `Edit ${label} budget` })
    await user.clear(within(dialog).getByLabelText('Monthly limit'))
    await user.type(within(dialog).getByLabelText('Monthly limit'), '450')
    await user.click(within(dialog).getByRole('button', { name: 'Save limit' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('This budget was already deleted')
    expect(within(dialog).queryByText('Budget not found.')).not.toBeInTheDocument()
    expect(within(dialog).getByLabelText('Monthly limit')).toHaveValue('450')
    // Retrying can't work, so Save is off; the list behind the dialog refreshes right away.
    expect(within(dialog).getByRole('button', { name: 'Save limit' })).toBeDisabled()
    await waitFor(() => expect(screen.queryByRole('article', { name: label, hidden: true })).not.toBeInTheDocument())

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Your budgets' })).toHaveFocus())
  })

  it('deletes a budget after confirmation', async () => {
    await signInAsDemo()
    const { items } = await budgetsApi.list()
    const target = items.find((b) => b.category === 'shopping') ?? items[0]
    if (!target) throw new Error('The demo seed has no budgets')
    const label = categoryLabel(target.category)
    const { user } = renderPage()

    await user.click(within(await findCard(target.category)).getByRole('button', { name: `Delete ${label} budget` }))
    const confirm = await screen.findByRole('alertdialog', { name: `Delete the ${label} budget?` })
    // Focus starts on the safe choice.
    expect(within(confirm).getByRole('button', { name: 'Keep budget' })).toHaveFocus()
    await user.click(within(confirm).getByRole('button', { name: 'Delete budget' }))

    await waitFor(() => expect(screen.queryByRole('article', { name: label })).not.toBeInTheDocument())
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getAllByRole('article')).toHaveLength(items.length - 1)
    expect(screen.getByText(`${label} budget deleted.`)).toBeInTheDocument()
    expect((await budgetsApi.list()).items).toHaveLength(items.length - 1)
    // The Delete button that opened the dialog is gone, so focus lands on the list, not <body>.
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Your budgets' })).toHaveFocus())
  })

  it('cancelling the delete confirmation keeps the budget', async () => {
    await signInAsDemo()
    const budget = await seededBudget('ok')
    const label = categoryLabel(budget.category)
    const { user } = renderPage()

    await user.click(within(await findCard(budget.category)).getByRole('button', { name: `Delete ${label} budget` }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Keep budget' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.getByRole('article', { name: label })).toBeInTheDocument()
  })

  it('keeps the delete confirmation open with an error when the delete fails', async () => {
    await signInAsDemo()
    const budget = await seededBudget('ok')
    const label = categoryLabel(budget.category)
    server.use(http.delete('*/api/v1/budgets/:id', serverError))
    const { user } = renderPage()

    await user.click(within(await findCard(budget.category)).getByRole('button', { name: `Delete ${label} budget` }))
    const confirm = await screen.findByRole('alertdialog', { name: `Delete the ${label} budget?` })
    await user.click(within(confirm).getByRole('button', { name: 'Delete budget' }))

    const alert = await within(confirm).findByRole('alert')
    expect(alert).toHaveTextContent('We couldn’t delete this budget')
    expect(alert).toHaveTextContent('Something went wrong on our end.')
    expect(screen.getByRole('alertdialog', { name: `Delete the ${label} budget?` })).toBeInTheDocument()
    expect(within(confirm).getByRole('button', { name: 'Delete budget' })).toBeEnabled()

    await user.click(within(confirm).getByRole('button', { name: 'Keep budget' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.getByRole('article', { name: label })).toBeInTheDocument()
    expect((await budgetsApi.list()).items.some((b) => b.id === budget.id)).toBe(true)
  })

  it('treats a budget already deleted elsewhere as deleted, and refreshes the list', async () => {
    await signInAsDemo()
    const budget = await seededBudget('ok')
    const label = categoryLabel(budget.category)
    const { user } = renderPage()
    const card = await findCard(budget.category)
    // Another tab deletes it after this page loaded, so the card is stale.
    await budgetsApi.remove(budget.id)

    await user.click(within(card).getByRole('button', { name: `Delete ${label} budget` }))
    const confirm = await screen.findByRole('alertdialog', { name: `Delete the ${label} budget?` })
    await user.click(within(confirm).getByRole('button', { name: 'Delete budget' }))

    // No dead-end "Budget not found." error: the dialog closes and the stale card is gone.
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(screen.queryByText('Budget not found.')).not.toBeInTheDocument()
    expect(screen.queryByRole('article', { name: label })).not.toBeInTheDocument()
    expect(screen.getByText(`The ${label} budget had already been deleted.`)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Your budgets' })).toHaveFocus())
  })

  it('suggests budgets from the last 30 days and pre-fills the create dialog', async () => {
    await signInAsDemo()
    const [summary, budgets] = await Promise.all([summaryApi.get('30d'), budgetsApi.list()])
    const suggestion = suggestBudgets(
      summary.spendingByCategory,
      budgets.items.map((b) => b.category),
    )[0]
    if (!suggestion) throw new Error('Expected at least one unbudgeted spending category in the demo data')
    const label = categoryLabel(suggestion.category)
    const { user } = renderPage()

    const section = await screen.findByRole('region', { name: 'Suggested budgets' })
    expect(within(section).getByText(/last 30 days\. Each suggestion/)).toBeInTheDocument()
    await user.click(await within(section).findByRole('button', { name: `Create ${label} budget` }))

    const dialog = await screen.findByRole('dialog', { name: 'New budget' })
    expect(within(dialog).getByLabelText('Category')).toHaveValue(suggestion.category)
    expect(within(dialog).getByLabelText('Monthly limit')).toHaveValue(centsToDollarInput(suggestion.limitCents))
    expect(suggestion.limitCents % 1000).toBe(0)
    expect(suggestion.limitCents).toBeGreaterThanOrEqual(suggestion.spentCents * 1.1)

    await user.click(within(dialog).getByRole('button', { name: 'Create budget' }))
    expect(await findCard(suggestion.category)).toBeInTheDocument()
    // Once budgeted, it's no longer suggested.
    await waitFor(() => expect(within(section).queryByRole('button', { name: `Create ${label} budget` })).not.toBeInTheDocument())
  })

  it('explains budgets and the 95% early warning when there are none yet', async () => {
    await signInAsNewUser()
    await profileApi.update({ onboardingComplete: true, riskTolerance: 'moderate', goals: ['emergency_fund'] })
    const { user } = renderPage()

    expect(await screen.findByText('No budgets yet')).toBeInTheDocument()
    expect(screen.getByText(/reaches 95% of a limit/)).toBeInTheDocument()
    expect(screen.getByText(/never block purchases or move money/)).toBeInTheDocument()
    expect(await screen.findByText(/No spending in the last 30 days yet/)).toBeInTheDocument()
    expect(screen.queryByText('Total budgeted')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Create your first budget' }))
    const dialog = await screen.findByRole('dialog', { name: 'New budget' })
    expect(within(dialog).getAllByRole('option')).toHaveLength(12) // placeholder + 11 spending categories
  })

  it('flags last-known-good data when the bank connection is down (NFR-REL-001)', async () => {
    await signInAsDemo()
    setFaults({ aggregatorDown: true })
    await accountsApi.refresh().catch(() => undefined) // fails and marks accounts stale
    renderPage()

    expect(await screen.findByText('Showing your last successful update')).toBeInTheDocument()
    expect(await screen.findAllByRole('article')).not.toHaveLength(0)
  })

  it('shows an error with a retry when budgets fail to load', async () => {
    await signInAsDemo()
    server.use(
      http.get('*/api/v1/budgets', () =>
        HttpResponse.json({ error: { code: 'unavailable', message: 'Budgets are temporarily unavailable.' } }, { status: 503 }),
      ),
    )
    renderPage()

    expect(await screen.findByText('We couldn’t load your budgets')).toBeInTheDocument()
    expect(screen.getByText('Budgets are temporarily unavailable.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New budget' })).toBeDisabled()
  })
})

describe('BudgetsPage: usage figures match what screen readers hear', () => {
  it('rounds the totals down like each card, and the meters speak the same words as the labels', async () => {
    await signInAsDemo()
    await serveBudgets([{ category: 'groceries', spentCents: 94_600, limitCents: 100_000, level: 'ok' }])
    renderPage()

    const card = await findCard('groceries')
    expect(within(card).getByText('94% used')).toBeInTheDocument()
    const cardMeter = within(card).getByRole('meter', { name: 'Groceries budget used' })
    expect(cardMeter).toHaveAttribute('aria-valuetext', '94% used')
    expect(cardMeter).toHaveAttribute('aria-valuenow', '94')

    // 94.6% overall is still "on track", so the totals tile must not read "95%".
    expect(screen.getByText('94% of your total budget')).toBeInTheDocument()
    expect(screen.queryByText('95% of your total budget')).not.toBeInTheDocument()
    expect(screen.getByRole('meter', { name: 'All budgets used' })).toHaveAttribute('aria-valuetext', '94% of your total budget')
  })

  it('shows exact percents exactly ($29.00 of $100.00 is 29%) and keeps an over-budget meter in range', async () => {
    await signInAsDemo()
    await serveBudgets([
      { category: 'dining', spentCents: 2_900, limitCents: 10_000, level: 'ok' },
      { category: 'entertainment', spentCents: 15_600, limitCents: 12_000, level: 'exceeded' },
    ])
    renderPage()

    const dining = await findCard('dining')
    expect(within(dining).getByText('29% used')).toBeInTheDocument()
    expect(within(dining).getByRole('meter')).toHaveAttribute('aria-valuetext', '29% used')

    const over = await findCard('entertainment')
    expect(within(over).getByText('130% used')).toBeInTheDocument()
    const meter = within(over).getByRole('meter', { name: 'Entertainment budget used' })
    expect(meter).toHaveAttribute('aria-valuemax', '100')
    expect(meter).toHaveAttribute('aria-valuenow', '100')
    expect(meter).toHaveAttribute('aria-valuetext', '130% used')
  })
})

describe('BudgetsPage: connection problems (NFR-REL-001)', () => {
  it('offers Try again on the stale-data banner, without promising an automatic retry on manual refresh', async () => {
    await signInAsDemo()
    await profileApi.updatePreferences({ refreshCadence: 'manual' })
    setFaults({ aggregatorDown: true })
    await accountsApi.refresh().catch(() => undefined) // fails and marks accounts stale
    const { user } = renderPage()

    const banner = await findAlert('Showing your last successful update')
    expect(await within(banner).findByText(/Choose Try again to check your bank now\./)).toBeInTheDocument()
    expect(banner).not.toHaveTextContent(/automatically/)

    setFaults({ aggregatorDown: false })
    await user.click(within(banner).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText('Showing your last successful update')).not.toBeInTheDocument())
    expect(screen.getByText('Your accounts are up to date.')).toBeInTheDocument()
  })

  it('keeps the banner and explains a retry that fails for another reason', async () => {
    await signInAsDemo()
    setFaults({ aggregatorDown: true })
    await accountsApi.refresh().catch(() => undefined)
    server.use(
      http.post('*/api/v1/accounts/refresh', () =>
        HttpResponse.json({ error: { code: 'server_error', message: 'The server had a problem.' } }, { status: 500 }),
      ),
    )
    const { user } = renderPage()

    const banner = await findAlert('Showing your last successful update')
    await user.click(within(banner).getByRole('button', { name: 'Try again' }))
    const failed = await findAlert('We couldn’t refresh your accounts')
    expect(within(failed).getByText('The server had a problem.')).toBeInTheDocument()
    expect(screen.getByText('Showing your last successful update')).toBeInTheDocument()
  })

  it('tells the user to reconnect a broken connection instead of calling it a temporary outage', async () => {
    await signInAsDemo()
    await setInstitutionStatus('Houndstooth Bank', 'error')
    // Guard: the summary still flags the data as not fresh, which used to show the outage banner.
    expect((await summaryApi.get('30d')).stale).toBe(true)
    renderPage()

    const alert = await findAlert('A connection needs attention')
    expect(alert).toHaveTextContent('Houndstooth Bank')
    expect(within(alert).getByRole('link', { name: 'Go to Accounts' })).toHaveAttribute('href', '/accounts')
    await findCard('groceries')
    expect(screen.queryByText('Showing your last successful update')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('shows both alerts when one bank is down and another needs relinking', async () => {
    await signInAsDemo()
    await setInstitutionStatus('Houndstooth Bank', 'error')
    await setInstitutionStatus('First Platypus Bank', 'stale')
    renderPage()

    expect(await findAlert('A connection needs attention')).toHaveTextContent('Houndstooth Bank')
    const banner = await findAlert('Showing your last successful update')
    expect(within(banner).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})
