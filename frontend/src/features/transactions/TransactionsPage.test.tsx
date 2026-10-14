import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import { accountsApi } from '@/api/accounts'
import { MOCK_BASE_PATH } from '@/api/config'
import { commit, getDb } from '@/api/mock/db'
import { setFaults } from '@/api/mock/faults'
import { server } from '@/api/mock/node'
import { type Account, CATEGORY_IDS, type CategoryId } from '@/api/schemas'
import { transactionsApi } from '@/api/transactions'
import { categoryLabel } from '@/components/categoryMeta'
import { renderWithProviders, signInAsDemo } from '@/test/utils'
import { categoryControlLabel, merchantOf } from './transactionLabels'
import TransactionsPage from './TransactionsPage'

function renderTransactions(url = '/transactions') {
  return renderWithProviders(<TransactionsPage />, { path: '/transactions', url })
}

/** The visible "Showing a–b of N" line (the sr-only live region adds a trailing "transactions."). */
const showing = (from: number, to: number) => new RegExp(`^Showing ${from}–${to} of [\\d,]+$`)

/** The per-row category pickers, i.e. one per visible transaction. */
const rowCategorySelects = () => screen.getAllByRole<HTMLSelectElement>('combobox', { name: /^Category for / })
const rows = () => within(screen.getByRole('list', { name: 'Transactions' })).getAllByRole('listitem')
const filterBar = () => screen.getByRole('search', { name: 'Filter transactions' })
/** The table's own persistent live region (rows and the loading skeleton use spans). */
function tableStatus() {
  const [region, ...others] = screen.getAllByRole('status').filter((el) => el.tagName === 'P')
  if (!region || others.length) throw new Error('Expected exactly one table-level status region')
  return region
}

/** A promise a mock handler can wait on, to hold a request open until the test releases it. */
function gate() {
  let release: () => void = () => {}
  const opened = new Promise<void>((resolve) => {
    release = () => resolve()
  })
  return { opened, release }
}

const serverError = () => HttpResponse.json({ error: { code: 'server_error', message: 'The server had a problem.' } }, { status: 500 })

/** Records the category of every PATCH /transactions/:id, then lets the mock backend handle it. */
function recordSaves(hold?: Promise<void>) {
  const sent: string[] = []
  server.use(
    http.patch(`*${MOCK_BASE_PATH}/transactions/:id`, async ({ request }) => {
      sent.push(((await request.clone().json()) as { category: string }).category)
      // Optionally hold the first save open; returning nothing falls through to the mock backend.
      if (hold && sent.length === 1) await hold
    }),
  )
  return sent
}

/** What Windows browsers do for an arrow key on a closed <select>: keydown, an immediate change, keyup. */
function arrowTo(select: HTMLSelectElement, value: CategoryId) {
  fireEvent.keyDown(select, { key: 'ArrowDown' })
  fireEvent.change(select, { target: { value } })
  fireEvent.keyUp(select, { key: 'ArrowDown' })
}

/** Categories other than `current`, in the order the picker lists them. */
const otherCategories = (current: string) => CATEGORY_IDS.filter((c) => c !== current)

const DRAFT_HINT = 'Not saved yet. Press Enter or move away to save, or Esc to undo.'

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Set accounts' sync status in the mock backend, by account id. */
async function setAccountStatus(changes: Record<string, Account['status']>) {
  const db = await getDb()
  for (const account of db.accounts) {
    const status = changes[account.id]
    if (status) account.status = status
  }
  commit(db)
}

describe('TransactionsPage', () => {
  it('filters by category and keeps the filter in the URL', async () => {
    await signInAsDemo()
    const { user, router } = renderTransactions()
    await screen.findByText(showing(1, 25))
    expect(new Set(rowCategorySelects().map((s) => s.value)).size).toBeGreaterThan(1)

    await user.selectOptions(within(filterBar()).getByLabelText('Category'), 'dining')

    await waitFor(() => expect(rowCategorySelects().every((s) => s.value === 'dining')).toBe(true))
    expect(rowCategorySelects().length).toBeGreaterThan(0)
    expect(new URLSearchParams(router.state.location.search).get('category')).toBe('dining')
  })

  it('reads filters from the URL, so /transactions?category=groceries works', async () => {
    await signInAsDemo()
    renderTransactions('/transactions?category=groceries')

    expect(within(filterBar()).getByLabelText('Category')).toHaveValue('groceries')
    await waitFor(() => expect(rowCategorySelects().length).toBeGreaterThan(0))
    expect(rowCategorySelects().every((s) => s.value === 'groceries')).toBe(true)
  })

  it('searches by merchant after a short pause in typing', async () => {
    await signInAsDemo()
    const { user, router } = renderTransactions()
    await screen.findByText(showing(1, 25))

    await user.type(within(filterBar()).getByLabelText('Search'), 'Streamflix')

    await waitFor(() => expect(new URLSearchParams(router.state.location.search).get('search')).toBe('Streamflix'))
    await waitFor(() => expect(rows().every((row) => within(row).queryByText('Streamflix') !== null)).toBe(true))
    expect(rows().length).toBeGreaterThan(0)
  })

  it('shows an empty state when nothing matches, and Clear filters resets everything', async () => {
    await signInAsDemo()
    const { user, router } = renderTransactions('/transactions?search=no-such-merchant&category=dining')

    expect(await screen.findByText('No transactions match these filters')).toBeInTheDocument()
    expect(within(filterBar()).getByLabelText('Search')).toHaveValue('no-such-merchant')

    await user.click(within(filterBar()).getByRole('button', { name: 'Clear filters' }))

    expect(await screen.findByText(showing(1, 25))).toBeInTheDocument()
    expect(router.state.location.search).toBe('')
    expect(within(filterBar()).getByLabelText('Search')).toHaveValue('')
    expect(within(filterBar()).getByLabelText('Category')).toHaveValue('')
    expect(within(filterBar()).getByLabelText('Search')).toHaveFocus()
  })

  it('recategorizes a transaction and marks it "Edited" (SRS 1.3, Scope FR5)', async () => {
    await signInAsDemo()
    const { user } = renderTransactions()
    await screen.findByText(showing(1, 25))
    expect(screen.queryByText('Edited')).not.toBeInTheDocument()

    const [select] = rowCategorySelects()
    if (!select) throw new Error('Expected at least one transaction')
    const target = select.value === 'health' ? 'travel' : 'health'
    await user.selectOptions(select, target)

    expect(await screen.findByText('Edited')).toBeInTheDocument()
    expect(rowCategorySelects()[0]).toHaveValue(target)
    const [saved] = (await transactionsApi.list({ pageSize: 1 })).items
    expect(saved).toMatchObject({ category: target, categorySource: 'user' })
  })

  it('reports a failed recategorization and keeps the original category', async () => {
    server.use(
      http.patch(`*${MOCK_BASE_PATH}/transactions/:id`, serverError),
    )
    await signInAsDemo()
    const { user } = renderTransactions()
    await screen.findByText(showing(1, 25))

    const [select] = rowCategorySelects()
    if (!select) throw new Error('Expected at least one transaction')
    const original = select.value
    await user.selectOptions(select, original === 'health' ? 'travel' : 'health')

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t change the category. The server had a problem.')
    expect(rowCategorySelects()[0]).toHaveValue(original)
    expect(rowCategorySelects()[0]).toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByText('Edited')).not.toBeInTheDocument()
  })

  it('pages with Next and Previous and keeps the page in the URL', async () => {
    await signInAsDemo()
    const { user, router } = renderTransactions()
    await screen.findByText(showing(1, 25))
    const firstPageIds = rowCategorySelects().map((s) => s.getAttribute('aria-label'))

    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText(showing(26, 50))).toBeInTheDocument()
    expect(new URLSearchParams(router.state.location.search).get('page')).toBe('2')
    await waitFor(() => expect(rowCategorySelects().map((s) => s.getAttribute('aria-label'))).not.toEqual(firstPageIds))

    await user.click(screen.getByRole('button', { name: 'Previous' }))
    expect(await screen.findByText(showing(1, 25))).toBeInTheDocument()
    expect(new URLSearchParams(router.state.location.search).get('page')).toBeNull()
    expect(screen.getByRole('button', { name: 'Previous' })).toHaveAttribute('aria-disabled', 'true')
  })

  it('keeps describing the rows on screen while the next page loads', async () => {
    const page2 = gate()
    server.use(
      http.get(`*${MOCK_BASE_PATH}/transactions`, async ({ request }) => {
        // Hold page 2 open; returning nothing falls through to the mock backend.
        if (new URL(request.url).searchParams.get('page') === '2') await page2.opened
      }),
    )
    await signInAsDemo()
    const { user, router } = renderTransactions()
    await screen.findByText(showing(1, 25))
    expect(screen.getByText(/^Showing 1–25 of [\d,]+ transactions\.$/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(new URLSearchParams(router.state.location.search).get('page')).toBe('2'))
    // Page 1's rows stay on screen (dimmed and busy), so the range still describes them, and
    // nothing announces page 2 before it's there.
    expect(screen.getByRole('list', { name: 'Transactions' }).closest('[aria-busy]')).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByText(showing(1, 25))).toBeInTheDocument()
    expect(screen.queryByText(/26–50/)).not.toBeInTheDocument()

    page2.release()
    expect(await screen.findByText(showing(26, 50))).toBeInTheDocument()
    expect(screen.getByText(/^Showing 26–50 of [\d,]+ transactions\.$/)).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Transactions' }).closest('[aria-busy]')).toBeNull()
  })

  it('shows account names as loading, not “Unknown account”, until the account list arrives', async () => {
    const accounts = gate()
    server.use(
      http.get(`*${MOCK_BASE_PATH}/accounts`, async () => {
        await accounts.opened
      }),
    )
    await signInAsDemo()
    renderTransactions()
    await screen.findByText(showing(1, 25))
    expect(screen.getAllByText('Loading account')).toHaveLength(25)
    expect(screen.queryByText('Unknown account')).not.toBeInTheDocument()

    accounts.release()
    await waitFor(() => expect(screen.queryByText('Loading account')).not.toBeInTheDocument())
    // Every row now names its account (the mask reads "ending in 1234" to screen readers).
    expect(within(screen.getByRole('list', { name: 'Transactions' })).getAllByText(/^ending in \d{4}$/)).toHaveLength(25)
    expect(screen.queryByText('Unknown account')).not.toBeInTheDocument()
  })

  it('says when account details can’t be loaded, on each row and on the Account filter', async () => {
    server.use(http.get(`*${MOCK_BASE_PATH}/accounts`, serverError))
    await signInAsDemo()
    renderTransactions()
    await screen.findByText(showing(1, 25))

    await waitFor(() => expect(screen.getAllByText('Account details unavailable')).toHaveLength(25))
    expect(screen.queryByText('Unknown account')).not.toBeInTheDocument()
    const accountFilter = within(filterBar()).getByLabelText('Account')
    expect(within(filterBar()).getByRole('alert')).toHaveTextContent('We couldn’t load your accounts, so you can’t filter by account right now.')
    expect(accountFilter).toHaveAccessibleDescription('We couldn’t load your accounts, so you can’t filter by account right now.')
    // It's a load failure, not something the user got wrong.
    expect(accountFilter).not.toHaveAttribute('aria-invalid')
  })

  it('shows a table with row and column headers on wide screens', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: query === '(min-width: 768px)',
          media: query,
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false,
        }) as MediaQueryList,
    )
    await signInAsDemo()
    renderTransactions()

    const table = await screen.findByRole('table', { name: 'Transactions' })
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Date', 'Description', 'Account', 'Category', 'Amount'])
    expect(within(table).getAllByRole('rowheader')).toHaveLength(25)
    expect(within(table).getAllByText(/••\d{4}/).length).toBeGreaterThan(0)
    expect(screen.queryByRole('list', { name: 'Transactions' })).not.toBeInTheDocument()
  })
  it('stores the last category picked when the first save is still in flight (FR5)', async () => {
    const firstSave = gate()
    const sent = recordSaves(firstSave.opened)
    await signInAsDemo()
    const { user, queryClient } = renderTransactions()
    await screen.findByText(showing(1, 25))

    const [select] = rowCategorySelects()
    if (!select) throw new Error('Expected at least one transaction')
    const [first, last] = otherCategories(select.value)
    if (!first || !last) throw new Error('Expected at least three categories')
    await user.selectOptions(select, first)
    await waitFor(() => expect(sent).toEqual([first]))
    await user.selectOptions(select, last)
    expect(select).toHaveValue(last)

    // Saves for one transaction run in order, so the held first save can't land after the second.
    firstSave.release()
    await waitFor(() => expect(queryClient.isMutating()).toBe(0))
    expect(sent).toEqual([first, last])
    const [saved] = (await transactionsApi.list({ pageSize: 1 })).items
    expect(saved).toMatchObject({ category: last, categorySource: 'user' })
    await waitFor(() => expect(select).toHaveValue(last))
    expect(screen.getByText('Edited')).toBeInTheDocument()
  })

  it('saves a category reached with the arrow keys only when Enter is pressed, not on every key (NFR-UI-001)', async () => {
    const sent = recordSaves()
    await signInAsDemo()
    const { user, queryClient } = renderTransactions()
    await screen.findByText(showing(1, 25))

    const [select] = rowCategorySelects()
    if (!select) throw new Error('Expected at least one transaction')
    select.focus()
    const steps = otherCategories(select.value).slice(0, 3)
    const last = steps.at(-1)
    if (!last) throw new Error('Expected at least four categories')
    for (const step of steps) arrowTo(select, step)

    // Nothing is sent while the user is still choosing; the picker shows the choice and says how to keep it.
    expect(select).toHaveValue(last)
    expect(queryClient.isMutating()).toBe(0)
    expect(screen.getAllByText(DRAFT_HINT).length).toBeGreaterThan(0)

    await user.keyboard('{Enter}')

    expect(await screen.findByText('Edited')).toBeInTheDocument()
    await waitFor(() => expect(queryClient.isMutating()).toBe(0))
    expect(sent).toEqual([last])
    expect(select).toHaveValue(last)
    expect(select).toHaveFocus()
    expect(screen.queryByText(DRAFT_HINT)).not.toBeInTheDocument()
    const [saved] = (await transactionsApi.list({ pageSize: 1 })).items
    expect(saved).toMatchObject({ category: last, categorySource: 'user' })
  })

  it('undoes an arrow-key choice with Esc, and saves one when focus leaves the picker', async () => {
    const sent = recordSaves()
    await signInAsDemo()
    const { user, queryClient } = renderTransactions()
    await screen.findByText(showing(1, 25))

    const [select] = rowCategorySelects()
    if (!select) throw new Error('Expected at least one transaction')
    select.focus()
    const original = select.value
    const [choice] = otherCategories(original)
    if (!choice) throw new Error('Expected another category')

    arrowTo(select, choice)
    await user.keyboard('{Escape}')
    expect(select).toHaveValue(original)
    expect(screen.queryByText(DRAFT_HINT)).not.toBeInTheDocument()

    arrowTo(select, choice)
    // Leaving saves too, and the hint says so, both on screen and in the row's status, so it isn't a silent save.
    expect(screen.getAllByText(DRAFT_HINT)).toHaveLength(2)
    await user.tab()

    expect(await screen.findByText('Edited')).toBeInTheDocument()
    await waitFor(() => expect(queryClient.isMutating()).toBe(0))
    expect(sent).toEqual([choice])
    expect(select).toHaveValue(choice)
  })

  it('moves focus to the next row and says where a recategorized row went when it leaves a category filter', async () => {
    await signInAsDemo()
    const [moving] = (await transactionsApi.list({ category: 'dining', pageSize: 1 })).items
    if (!moving) throw new Error('The demo seed should include dining transactions')
    const { user } = renderTransactions('/transactions?category=dining')
    await waitFor(() => expect(rowCategorySelects().length).toBeGreaterThan(1))

    const [select, next] = rowCategorySelects()
    if (!select || !next) throw new Error('Expected at least two dining transactions')
    expect(select).toHaveAccessibleName(categoryControlLabel(moving))
    await user.selectOptions(select, 'groceries')

    await waitFor(() => expect(select).not.toBeInTheDocument())
    // Focus continues at the row that took its place instead of falling to <body> (WCAG 2.4.3).
    expect(next).toHaveFocus()
    expect(rowCategorySelects()[0]).toBe(next)
    // The row's own status message left with it, so the table's live region explains the move.
    expect(screen.getByText(new RegExp(`^Moved ${escapeRegExp(merchantOf(moving))} to ${categoryLabel('groceries')}\\. It no longer matches this filter\\. Showing 1–`))).toHaveAttribute(
      'role',
      'status',
    )
    const [saved] = (await transactionsApi.list({ search: merchantOf(moving), from: moving.date, to: moving.date, category: 'groceries' })).items
    expect(saved).toMatchObject({ id: moving.id, category: 'groceries' })
  })

  it('keeps focus on the list when the only matching row leaves the filter', async () => {
    await signInAsDemo()
    const dining = (await transactionsApi.list({ category: 'dining', pageSize: 100 })).items
    const onlyOne = dining.find((t) => dining.filter((d) => d.date === t.date).length === 1)
    if (!onlyOne) throw new Error('Expected a day with a single dining transaction')
    const { user } = renderTransactions(`/transactions?category=dining&from=${onlyOne.date}&to=${onlyOne.date}`)
    await waitFor(() => expect(rowCategorySelects()).toHaveLength(1))

    const [select] = rowCategorySelects()
    if (!select) throw new Error('Expected the one dining transaction')
    await user.selectOptions(select, 'groceries')

    expect(await screen.findByText('No transactions match these filters')).toBeInTheDocument()
    const focused = document.activeElement
    expect(focused).not.toBe(document.body)
    expect(focused).toContainElement(screen.getByText('No transactions match these filters'))
    expect(screen.getByText(new RegExp(`^Moved ${escapeRegExp(merchantOf(onlyOne))} to Groceries\\. It no longer matches this filter\\.`))).toBeInTheDocument()
  })

  it('drops the “moved” message once the user changes the filter, even while the next list loads', async () => {
    let hold: Promise<void> | undefined
    server.use(
      http.get(`*${MOCK_BASE_PATH}/transactions`, async () => {
        // Hold the list open while `hold` is set; returning nothing falls through to the mock backend.
        if (hold) await hold
      }),
    )
    await signInAsDemo()
    const { user } = renderTransactions('/transactions?category=groceries')
    await waitFor(() => expect(rowCategorySelects().length).toBeGreaterThan(1))
    const [select] = rowCategorySelects()
    if (!select) throw new Error('Expected a groceries transaction')
    await user.selectOptions(select, 'dining')
    await waitFor(() => expect(select).not.toBeInTheDocument())
    expect(tableStatus()).toHaveTextContent(/^Moved .+ to Dining out\. It no longer matches this filter\. Showing 1–/)

    // Switch to the category it moved to, holding that list open. The previous rows stay on screen
    // (dimmed), but "it no longer matches this filter" is now wrong, so it must not be re-announced.
    const next = gate()
    hold = next.opened
    await user.selectOptions(within(filterBar()).getByLabelText('Category'), 'dining')
    await waitFor(() => expect(screen.getByRole('list', { name: 'Transactions' }).closest('[aria-busy]')).toHaveAttribute('aria-busy', 'true'))
    expect(tableStatus()).not.toHaveTextContent(/Moved/)

    hold = undefined
    next.release()
    await waitFor(() => expect(rowCategorySelects().every((s) => s.value === 'dining')).toBe(true))
    await waitFor(() => expect(tableStatus()).toHaveTextContent(/^Showing 1–/))
    expect(tableStatus()).not.toHaveTextContent(/Moved/)
  })

  it('doesn’t repeat an old “moved” message when the user comes back to that filter', async () => {
    await signInAsDemo()
    const { user } = renderTransactions('/transactions?category=groceries')
    await waitFor(() => expect(rowCategorySelects().length).toBeGreaterThan(1))
    const [select] = rowCategorySelects()
    if (!select) throw new Error('Expected a groceries transaction')
    await user.selectOptions(select, 'dining')
    await waitFor(() => expect(select).not.toBeInTheDocument())
    expect(tableStatus()).toHaveTextContent(/^Moved /)

    const category = within(filterBar()).getByLabelText('Category')
    await user.selectOptions(category, 'dining')
    await waitFor(() => expect(rowCategorySelects().every((s) => s.value === 'dining')).toBe(true))
    await user.selectOptions(category, 'groceries')

    // The groceries list comes back from the cache, but the move it explained is old news.
    await waitFor(() => expect(rowCategorySelects().every((s) => s.value === 'groceries')).toBe(true))
    await waitFor(() => expect(tableStatus()).toHaveTextContent(/^Showing 1–/))
    expect(tableStatus()).not.toHaveTextContent(/Moved/)
  })

  it('names each row’s category picker by merchant, date, and amount, so repeat merchants are told apart (NFR-UI-002)', async () => {
    await signInAsDemo()
    const { items } = await transactionsApi.list({ pageSize: 25 })
    const merchants = items.map(merchantOf)
    // Guard: the first page repeats merchants, so names by merchant alone would collide.
    expect(new Set(merchants).size).toBeLessThan(merchants.length)
    renderTransactions()
    await screen.findByText(showing(1, 25))

    const names = rowCategorySelects().map((s) => s.getAttribute('aria-label'))
    expect(names).toEqual(items.map(categoryControlLabel))
    expect(new Set(names).size).toBe(names.length)
    expect(names[0]).toMatch(/^Category for .+, [A-Z][a-z]{2} \d{1,2}, \d{4}, [+−]\$[\d,]+\.\d{2}$/)
  })
})

describe('TransactionsPage freshness (NFR-REL-001, UC-DASH-01 alt 4a)', () => {
  it('says when the transactions were last updated', async () => {
    await signInAsDemo()
    renderTransactions()

    expect(await screen.findByText('Updated')).toBeInTheDocument()
    expect(screen.queryByText(/^Last successful update/)).not.toBeInTheDocument()
    expect(screen.queryByText('Showing your last successful update')).not.toBeInTheDocument()
  })

  it('keeps listing last-known-good transactions, clearly labeled, when the bank can’t be reached', async () => {
    await signInAsDemo()
    setFaults({ aggregatorDown: true })
    await expect(accountsApi.refresh()).rejects.toMatchObject({ code: 'aggregator_unavailable' })
    renderTransactions()

    expect(await screen.findByText('Showing your last successful update')).toBeInTheDocument()
    expect(screen.getByText(/^Last successful update/)).toBeInTheDocument()
    expect(await screen.findByText(showing(1, 25))).toBeInTheDocument()
  })

  it('counts a connection that needs relinking as out of date, like the summary does', async () => {
    await signInAsDemo()
    const [broken] = await accountsApi.list().then((r) => r.items)
    if (!broken) throw new Error('The demo user should have accounts')
    await setAccountStatus({ [broken.id]: 'error' })
    renderTransactions()

    expect(await screen.findByText(/^Last successful update/)).toBeInTheDocument()
    expect(screen.queryByText('Updated')).not.toBeInTheDocument()
  })

  it('narrows freshness to the account being filtered', async () => {
    await signInAsDemo()
    const [behind, current] = await accountsApi.list().then((r) => r.items)
    if (!behind || !current) throw new Error('The demo user should have at least two accounts')
    await setAccountStatus({ [behind.id]: 'stale' })
    const { user } = renderTransactions(`/transactions?accountId=${current.id}`)

    expect(await screen.findByText('Updated')).toBeInTheDocument()
    expect(screen.queryByText('Showing your last successful update')).not.toBeInTheDocument()

    await user.selectOptions(within(filterBar()).getByLabelText('Account'), behind.id)

    expect(await screen.findByText('Showing your last successful update')).toBeInTheDocument()
    expect(screen.getByText(/^Last successful update/)).toBeInTheDocument()
  })
})
