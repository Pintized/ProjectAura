import { FilterX, ReceiptText, Search, SearchX } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useAccounts } from '@/api/accounts'
import { CATEGORY_IDS } from '@/api/schemas'
import { CATEGORY_META } from '@/components/categoryMeta'
import { LastUpdated, RelinkNeededBanner, StaleDataBanner } from '@/components/LastUpdated'
import { Button } from '@/components/ui/Button'
import { buttonClasses } from '@/components/ui/buttonClasses'
import { Card } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/Feedback'
import { Field, Input, Select } from '@/components/ui/Field'
import { PageHeader } from '@/components/ui/PageHeader'
import { accountShortName, groupByInstitution, oldestSync } from '@/features/accounts/accountMeta'
import { TransactionTable } from './TransactionTable'
import { EMPTY_FILTERS, type TransactionFilters, hasActiveFilters, isCategoryId, readFilters, toQuery, writeFilters } from './transactionFilters'

const SEARCH_DEBOUNCE_MS = 300

/** Transactions: search, filter, and manually recategorize (SRS 1.3; Scope FR5, FR7, FR9). */
export default function TransactionsPage() {
  const [params, setParams] = useSearchParams()
  const filters = readFilters(params)
  const accounts = useAccounts()
  const searchRef = useRef<HTMLInputElement>(null)

  // Every change replaces the history entry, so Back leaves the page instead of undoing filters one by one.
  const update = useCallback((patch: Partial<TransactionFilters>) => setParams((prev) => writeFilters(prev, patch), { replace: true }), [setParams])

  // The search box is local state that reaches the URL (and the API) after a short pause in typing.
  const [searchText, setSearchText] = useState(filters.search)
  const [lastUrlSearch, setLastUrlSearch] = useState(filters.search)
  if (filters.search !== lastUrlSearch) {
    // The URL changed underneath us (Clear filters, Back/Forward): follow it.
    setLastUrlSearch(filters.search)
    if (filters.search !== searchText.trim()) setSearchText(filters.search)
  }
  useEffect(() => {
    const next = searchText.trim()
    if (next === filters.search) return
    const timer = setTimeout(() => update({ search: next }), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [searchText, filters.search, update])

  const active = hasActiveFilters(filters)
  const clearFilters = () => {
    setSearchText('')
    setParams((prev) => writeFilters(prev, { ...EMPTY_FILTERS }), { replace: true })
    searchRef.current?.focus()
  }
  const dateError = filters.from && filters.to && filters.from > filters.to ? 'The end date is before the start date.' : undefined
  const accountList = accounts.data ?? []
  const unknownAccount = filters.accountId !== '' && accounts.isSuccess && !accountList.some((a) => a.id === filters.accountId)

  // NFR-REL-001 / UC-DASH-01 alt 4a: these rows are last-known-good data, so say how fresh they are.
  // Filtered to one account, that account's sync is what matters; otherwise the oldest one is the
  // honest "as of" time. "Stale" uses the summary's rule (any status but "ok"). A connection that
  // needs relinking gets its own alert, because waiting or refreshing can't fix it.
  const shownAccounts = filters.accountId ? accountList.filter((a) => a.id === filters.accountId) : accountList
  const syncedAt = oldestSync(shownAccounts)
  const stale = shownAccounts.some((a) => a.status !== 'ok')
  const unreachable = shownAccounts.some((a) => a.status === 'stale')

  return (
    <>
      <PageHeader
        title="Transactions"
        description="Every purchase, payment, and deposit from your linked accounts. If something landed in the wrong category, change it here and your budgets and insights update to match."
        actions={shownAccounts.length ? <LastUpdated at={syncedAt} stale={stale} /> : null}
      />

      <div className="flex flex-col gap-6">
        <RelinkNeededBanner accounts={shownAccounts} />
        {unreachable ? <StaleDataBanner at={syncedAt} /> : null}
        <div
          role="search"
          aria-label="Filter transactions"
          className="grid grid-cols-1 gap-4 rounded-xl border border-line bg-surface p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-3 xl:grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,1fr))_auto]"
        >
          <Field label="Search" className="sm:col-span-2 lg:col-span-1">
            {({ id }) => (
              <div className="relative">
                <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" />
                <Input
                  ref={searchRef}
                  id={id}
                  type="search"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Merchant or description"
                  autoComplete="off"
                  className="pl-9"
                />
              </div>
            )}
          </Field>
          {/* A failed account list isn't the user's mistake, so it's announced without marking the select invalid. */}
          <Field label="Account" error={accounts.isError ? 'We couldn’t load your accounts, so you can’t filter by account right now.' : undefined}>
            {({ id, describedBy }) => (
              <Select id={id} value={filters.accountId} aria-describedby={describedBy} onChange={(e) => update({ accountId: e.target.value })}>
                <option value="">All accounts</option>
                {unknownAccount ? <option value={filters.accountId}>An account that’s no longer linked</option> : null}
                {groupByInstitution(accountList).map((group) => (
                  <optgroup key={group.institutionId} label={group.institutionName}>
                    {group.accounts.map((account) => (
                      <option key={account.id} value={account.id}>
                        {accountShortName(account)}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Category">
            {({ id }) => (
              <Select
                id={id}
                value={filters.category}
                onChange={(e) => {
                  const next = e.target.value
                  update({ category: isCategoryId(next) ? next : '' })
                }}
              >
                <option value="">All categories</option>
                {CATEGORY_IDS.map((category) => (
                  <option key={category} value={category}>
                    {CATEGORY_META[category].label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="From">
            {({ id }) => <Input id={id} type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => update({ from: e.target.value })} />}
          </Field>
          <Field label="To" error={dateError}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                type="date"
                value={filters.to}
                min={filters.from || undefined}
                aria-describedby={describedBy}
                aria-invalid={invalid}
                onChange={(e) => update({ to: e.target.value })}
              />
            )}
          </Field>
          <div className="flex items-end">
            <Button variant="ghost" icon={<FilterX aria-hidden className="size-4" />} disabled={!active} onClick={clearFilters} className="w-full sm:w-auto">
              Clear filters
            </Button>
          </div>
        </div>

        <Card>
          <TransactionTable
            query={toQuery(filters)}
            page={filters.page}
            onPageChange={(page) => update({ page })}
            label="Transactions"
            empty={
              active ? (
                <EmptyState
                  icon={<SearchX aria-hidden />}
                  title="No transactions match these filters"
                  action={
                    <Button variant="secondary" icon={<FilterX aria-hidden className="size-4" />} onClick={clearFilters}>
                      Clear filters
                    </Button>
                  }
                >
                  Try a different search, another category, or a wider date range.
                </EmptyState>
              ) : (
                <EmptyState
                  icon={<ReceiptText aria-hidden />}
                  title="No transactions yet"
                  action={
                    <Link to="/accounts" className={buttonClasses('secondary')}>
                      Go to Accounts
                    </Link>
                  }
                >
                  Link a bank account and its transactions will show up here.
                </EmptyState>
              )
            }
          />
        </Card>
      </div>
    </>
  )
}
