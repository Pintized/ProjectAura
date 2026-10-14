import { ChevronLeft, ChevronRight, Clock, LoaderCircle, Pencil, ReceiptText } from 'lucide-react'
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useAccounts } from '@/api/accounts'
import { errorMessage } from '@/api/http'
import { type Account, CATEGORY_IDS, type CategoryId, type Transaction, type TransactionPage, type TransactionQuery } from '@/api/schemas'
import { useRecategorizeTransaction, useTransactions } from '@/api/transactions'
import { CATEGORY_META, categoryLabel } from '@/components/categoryMeta'
import { Money } from '@/components/Money'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { Select } from '@/components/ui/Field'
import { cn } from '@/lib/cn'
import { formatDate } from '@/lib/format'
import { AccountMask } from '@/features/accounts/AccountMask'
import { isCategoryId } from './transactionFilters'
import { categoryControlLabel, merchantOf } from './transactionLabels'
import { useMediaQuery } from './useMediaQuery'

const DEFAULT_PAGE_SIZE = 25
/** Below this width the table becomes a stacked list (NFR-UI-001: no horizontal page scroll at 360 px). */
const TABLE_MEDIA_QUERY = '(min-width: 768px)'
const count = new Intl.NumberFormat('en-US')

/** A recategorized row that no longer matches the category filter, so the next refresh drops it. */
interface LeavingRow {
  index: number
  merchant: string
  category: CategoryId
  /** Its category picker had focus when the save was sent. */
  hadFocus: boolean
  /** The view it was saved in. A different filter or page has nothing to explain. */
  filterKey: string
  page: number
}

/** Lets the table follow saves made in its rows (see CategoryControl). */
interface SaveTracker {
  sent: (txn: Transaction, index: number, category: CategoryId, hadFocus: boolean) => void
  failed: (txn: Transaction) => void
}

function movedMessage(rows: readonly LeavingRow[]): string {
  const moves = rows.map((r) => `Moved ${r.merchant} to ${categoryLabel(r.category)}.`).join(' ')
  return `${moves} ${rows.length === 1 ? 'It no longer matches' : 'They no longer match'} this filter.`
}

export interface TransactionTableProps {
  /** Filters. `query.page` works as a controlled page too; the `page` prop wins if both are set. */
  query?: TransactionQuery
  /** Controlled page (1-based). Leave `page` and `query.page` unset to let the table page by itself. */
  page?: number
  onPageChange?: (page: number) => void
  pageSize?: number
  /** Hide the account column, e.g. on a single account's page. */
  showAccount?: boolean
  /** Accessible name for the table or list. */
  label?: string
  /** Shown when nothing matches the query. */
  empty?: ReactNode
}

/**
 * Reusable, paginated transaction list with inline manual categorization (SRS 1.3; Scope FR5).
 * A table with row/column headers on wide screens, a stacked list on small ones. Previous rows
 * stay on screen (dimmed) while the next page or filter loads, so the layout never jumps.
 */
export function TransactionTable({ query = {}, page, onPageChange, pageSize, showAccount = true, label = 'Transactions', empty }: TransactionTableProps) {
  const { page: queryPage, pageSize: queryPageSize, ...filters } = query
  const size = pageSize ?? queryPageSize ?? DEFAULT_PAGE_SIZE
  const controlledPage = page ?? queryPage

  // Uncontrolled paging resets to page 1 whenever the filters change.
  const filterKey = JSON.stringify(filters)
  const [own, setOwn] = useState({ filterKey, page: 1 })
  const currentPage = controlledPage ?? (own.filterKey === filterKey ? own.page : 1)
  const goTo = (next: number) => {
    if (controlledPage === undefined) setOwn({ filterKey, page: next })
    onPageChange?.(next)
  }

  const txns = useTransactions({ ...filters, page: currentPage, pageSize: size })
  const accounts = useAccounts()
  const isWide = useMediaQuery(TABLE_MEDIA_QUERY)
  const accountsById = new Map((accounts.data ?? []).map((a) => [a.id, a]))

  // Recategorizing in a category-filtered view (e.g. /transactions?category=dining) drops the row
  // once the list refreshes, and the focused picker goes with it. Remember such saves so that when
  // the row leaves, focus moves on to the row now in its place instead of falling to <body>, and the
  // table's own live region says where it went (the row's would vanish with it). NFR-UI-001/002.
  const rootRef = useRef<HTMLDivElement>(null)
  const [leaving, setLeaving] = useState<ReadonlyMap<string, LeavingRow>>(new Map())
  const [checked, setChecked] = useState<TransactionPage>()
  const [moved, setMoved] = useState<{ data: TransactionPage; text: string; focusIndex: number | null; view: string } | null>(null)
  // The message explains one list. Once the user goes to another filter or page it's old news: it
  // would be wrong there ("no longer matches this filter"), and stale if they come back to this one.
  const view = JSON.stringify([filterKey, currentPage, size])
  if (moved && moved.view !== view) setMoved(null)
  const tracker: SaveTracker = {
    sent: (txn, index, category, hadFocus) =>
      setLeaving((prev) => {
        const next = new Map(prev)
        if (filters.category !== undefined && category !== filters.category) {
          next.set(txn.id, { index, merchant: merchantOf(txn), category, hadFocus, filterKey, page: currentPage })
        } else {
          next.delete(txn.id) // moved back into the filter: it stays
        }
        return next
      }),
    failed: (txn) =>
      setLeaving((prev) => {
        const next = new Map(prev)
        next.delete(txn.id)
        return next
      }),
  }
  // Each settled result is checked once for rows that have left since the save.
  const settledData = txns.isPlaceholderData ? undefined : txns.data
  if (settledData && settledData !== checked && leaving.size > 0) {
    setChecked(settledData)
    const gone: LeavingRow[] = []
    const stay = new Map<string, LeavingRow>()
    for (const [id, row] of leaving) {
      if (row.filterKey !== filterKey || row.page !== currentPage) continue // a different view has nothing to explain
      if (settledData.items.some((t) => t.id === id)) stay.set(id, row)
      else gone.push(row)
    }
    setLeaving(stay)
    if (gone.length) {
      const focusIndex = gone.some((r) => r.hadFocus) ? Math.min(...gone.map((r) => r.index)) : null
      setMoved({ data: settledData, text: movedMessage(gone), focusIndex, view })
    }
  }
  useLayoutEffect(() => {
    // Only take over focus the removed row dropped; if the user already moved on, leave it be.
    const active = document.activeElement
    if (moved?.focusIndex == null || (active !== null && active !== document.body)) return
    const pickers = rootRef.current?.querySelectorAll<HTMLSelectElement>('select[data-category-control]') ?? []
    const target = pickers[Math.min(moved.focusIndex, pickers.length - 1)] ?? rootRef.current
    target?.focus()
  }, [moved])

  const rowsProps = { accountsById, accountsStatus: accounts.status, showAccount, label, tracker }

  let content: ReactNode
  let announcement = ''
  if (txns.data === undefined) {
    content = txns.isError ? (
      <ErrorState title="We couldn’t load transactions" message={errorMessage(txns.error)} onRetry={() => void txns.refetch()} />
    ) : (
      <TableSkeleton />
    )
  } else {
    // Describe the rows actually on screen. While the next page or filter loads, those are still the
    // previous result (dimmed), so the range comes from the data's own page, not the requested one.
    const { items, total, page: shownPage, pageSize: shownPageSize } = txns.data
    const first = (shownPage - 1) * shownPageSize + 1
    const last = Math.min(total, first + items.length - 1)
    const dimmed = txns.isPlaceholderData
    if (total === 0) {
      if (!dimmed) announcement = 'No transactions found.'
      content = empty ?? <EmptyState icon={<ReceiptText aria-hidden />} title="No transactions yet" />
    } else if (items.length === 0) {
      content = (
        <EmptyState
          title="This page is empty"
          action={
            <Button variant="secondary" onClick={() => goTo(1)}>
              Go to the first page
            </Button>
          }
        >
          There are only {count.format(total)} transactions, so there&rsquo;s nothing on page {shownPage}.
        </EmptyState>
      )
    } else {
      const range = `Showing ${count.format(first)}–${count.format(last)} of ${count.format(total)}`
      // Announce only settled results; aria-busy covers the loading state.
      if (!dimmed) announcement = `${range} transactions.`
      content = (
        <>
          {txns.isError ? (
            <Alert tone="warn" className="m-4" title="Couldn’t refresh these transactions">
              {errorMessage(txns.error)} You&rsquo;re seeing the last list we loaded.
            </Alert>
          ) : null}
          <div aria-busy={dimmed || undefined} className={cn('transition-opacity', dimmed && 'opacity-60')}>
            {isWide ? <DesktopTable items={items} {...rowsProps} /> : <StackedList items={items} {...rowsProps} />}
          </div>
          {/* Previous/Next step from the requested page, so pressing Next twice while loading goes two pages on. */}
          <Pagination
            range={range}
            hasPrev={currentPage > 1}
            hasNext={currentPage * shownPageSize < total}
            loading={dimmed}
            onPrev={() => goTo(currentPage - 1)}
            onNext={() => goTo(currentPage + 1)}
          />
        </>
      )
    }
  }

  // A row that just left the filter is explained along with the new range, until the list changes
  // again. Only next to settled rows: while another list loads, the region stays quiet (aria-busy).
  const status = [moved && moved.data === txns.data && !txns.isPlaceholderData ? moved.text : '', announcement].filter(Boolean).join(' ')
  return (
    // Focusable (not tabbable) so focus has somewhere to go when the last matching row leaves.
    <div ref={rootRef} tabIndex={-1} className="outline-none">
      {/* One persistent live region, so result changes are announced politely (NFR-UI-002). */}
      <p role="status" className="sr-only">
        {status}
      </p>
      {content}
    </div>
  )
}

interface RowsProps {
  items: Transaction[]
  accountsById: Map<string, Account>
  accountsStatus: AccountsStatus
  showAccount: boolean
  label: string
  tracker: SaveTracker
}

type AccountsStatus = ReturnType<typeof useAccounts>['status']

function AccountName({ account, status }: { account: Account | undefined; status: AccountsStatus }) {
  if (account) {
    return (
      <>
        {account.name} <AccountMask mask={account.mask} className="text-ink-3" />
      </>
    )
  }
  // A span, not <Skeleton/> (a div), because this also renders inside a <p> in the stacked list.
  if (status === 'pending') {
    return (
      <>
        <span aria-hidden className="inline-block h-3.5 w-28 animate-pulse rounded-md bg-surface-2 align-middle" />
        <span className="sr-only">Loading account</span>
      </>
    )
  }
  if (status === 'error') return <span className="text-ink-3">Account details unavailable</span>
  return <span className="text-ink-3">Unknown account</span>
}

function DesktopTable({ items, accountsById, accountsStatus, showAccount, label, tracker }: RowsProps) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{label}</caption>
        <thead>
          <tr className="border-b border-line text-left text-ink-2">
            <th scope="col" className="py-3 pr-4 pl-5 font-medium">
              Date
            </th>
            <th scope="col" className="py-3 pr-4 font-medium">
              Description
            </th>
            {showAccount ? (
              <th scope="col" className="py-3 pr-4 font-medium">
                Account
              </th>
            ) : null}
            <th scope="col" className="py-3 pr-4 font-medium">
              Category
            </th>
            <th scope="col" className="py-3 pr-5 text-right font-medium">
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((t, index) => {
            const merchant = merchantOf(t)
            return (
              <tr key={t.id} className="border-b border-line align-top last:border-0">
                <td className="py-3 pr-4 pl-5 whitespace-nowrap text-ink-2 tabular">
                  <time dateTime={t.date}>{formatDate(t.date)}</time>
                </td>
                <th scope="row" className="py-3 pr-4 text-left font-normal">
                  <span className="block font-medium text-ink">{merchant}</span>
                  {t.description !== merchant ? <span className="block text-ink-3">{t.description}</span> : null}
                  {t.pending ? <PendingBadge className="mt-1" /> : null}
                </th>
                {showAccount ? (
                  <td className="py-3 pr-4 text-ink-2">
                    <AccountName account={accountsById.get(t.accountId)} status={accountsStatus} />
                  </td>
                ) : null}
                <td className="py-2 pr-4">
                  <CategoryControl txn={t} index={index} tracker={tracker} />
                </td>
                <td className="py-3 pr-5 text-right font-medium whitespace-nowrap text-ink tabular">
                  <Money cents={t.amountCents} tone="signed" />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function StackedList({ items, accountsById, accountsStatus, showAccount, label, tracker }: RowsProps) {
  return (
    <ul aria-label={label} className="divide-y divide-line">
      {items.map((t, index) => {
        const merchant = merchantOf(t)
        return (
          <li key={t.id} className="flex flex-col gap-3 px-4 py-4 sm:px-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium break-words text-ink">{merchant}</p>
                <p className="text-sm text-ink-2">
                  <time dateTime={t.date}>{formatDate(t.date)}</time>
                  {showAccount ? (
                    <>
                      {' · '}
                      <AccountName account={accountsById.get(t.accountId)} status={accountsStatus} />
                    </>
                  ) : null}
                </p>
              </div>
              <span className="shrink-0 font-semibold text-ink tabular">
                <Money cents={t.amountCents} tone="signed" />
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <CategoryControl txn={t} index={index} tracker={tracker} />
              {t.pending ? <PendingBadge /> : null}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function PendingBadge({ className }: { className?: string }) {
  return (
    <Badge tone="warn" icon={<Clock aria-hidden className="size-3" />} className={className}>
      Pending
    </Badge>
  )
}

/** A `change` this soon after an arrow, Home/End, Page or letter key came from that key, not from a pick in the open list. */
const KEYED_CHANGE_WINDOW_MS = 100
const BROWSE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'])
/** Leaving the picker (Tab, a click elsewhere) saves too, so the hint says so: no silent saves. */
const DRAFT_HINT = 'Not saved yet. Press Enter or move away to save, or Esc to undo.'

/**
 * Inline manual categorization (SRS 1.3; Scope FR5). Budgets and insights refresh after a change.
 *
 * When it saves (NFR-UI-001): a pick from the open list (mouse, touch, or Enter in the popup) saves
 * right away. But on Windows the arrow keys change a closed <select> on every press, and letter keys
 * do it everywhere (type-ahead). Saving each of those would send a request per key press, and in a
 * category-filtered list the row would vanish after the first one. So a change made by a key press
 * waits as a draft until the user presses Enter or leaves the picker; Esc puts the saved one back.
 * Saves for one transaction run in order (see useRecategorizeTransaction), so the last choice wins.
 */
function CategoryControl({ txn, index, tracker }: { txn: Transaction; index: number; tracker: SaveTracker }) {
  const recategorize = useRecategorizeTransaction(txn.id)
  const errorId = useId()
  const selectRef = useRef<HTMLSelectElement>(null)
  const keyedAt = useRef(Number.NEGATIVE_INFINITY)
  const [draft, setDraft] = useState<CategoryId | null>(null)
  // The category the row will have once pending saves finish (they stay pending until the list has
  // refetched), so the chosen category shows right away.
  const saved = recategorize.isPending ? recategorize.variables.category : txn.category

  const save = (category: CategoryId) => {
    setDraft(null)
    if (category === saved) return
    tracker.sent(txn, index, category, document.activeElement === selectRef.current)
    recategorize.mutate({ id: txn.id, category }, { onError: () => tracker.failed(txn) })
  }
  const saveDraft = () => {
    if (draft !== null) save(draft)
  }
  // Keep a draft even if the row goes away without a blur first (e.g. Back while the picker has focus).
  const flushRef = useRef(saveDraft)
  useEffect(() => {
    flushRef.current = saveDraft
  })
  useEffect(() => () => flushRef.current(), [])

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          ref={selectRef}
          data-category-control
          aria-label={categoryControlLabel(txn)}
          value={draft ?? saved}
          onKeyDown={(e) => {
            if (draft !== null && e.key === 'Enter') {
              e.preventDefault()
              save(draft)
            } else if (draft !== null && e.key === 'Escape') {
              setDraft(null)
            } else if (!e.altKey && !e.ctrlKey && !e.metaKey && (BROWSE_KEYS.has(e.key) || e.key.length === 1)) {
              keyedAt.current = performance.now()
            }
          }}
          onChange={(e) => {
            const next = e.target.value
            if (!isCategoryId(next)) return
            if (performance.now() - keyedAt.current < KEYED_CHANGE_WINDOW_MS) setDraft(next === saved ? null : next)
            else save(next)
          }}
          onBlur={saveDraft}
          aria-invalid={recategorize.isError || undefined}
          aria-describedby={recategorize.isError ? errorId : undefined}
          className="h-9 w-40"
        >
          {CATEGORY_IDS.map((id) => (
            <option key={id} value={id}>
              {CATEGORY_META[id].label}
            </option>
          ))}
        </Select>
        {recategorize.isPending ? <LoaderCircle aria-hidden className="size-4 animate-spin text-ink-3" /> : null}
        {txn.categorySource === 'user' ? (
          <Badge tone="info" icon={<Pencil aria-hidden className="size-3" />}>
            Edited
          </Badge>
        ) : null}
      </div>
      {draft !== null ? (
        <p aria-hidden className="text-xs text-ink-2">
          {DRAFT_HINT}
        </p>
      ) : null}
      {recategorize.isError ? (
        <p id={errorId} role="alert" className="text-sm text-bad">
          Couldn&rsquo;t change the category. {errorMessage(recategorize.error)}
        </p>
      ) : null}
      <span role="status" className="sr-only">
        {draft !== null
          ? DRAFT_HINT
          : recategorize.isPending
            ? 'Saving category…'
            : recategorize.isSuccess
              ? `Category changed to ${categoryLabel(txn.category)}.`
              : ''}
      </span>
    </div>
  )
}

function Pagination({ range, hasPrev, hasNext, loading, onPrev, onNext }: { range: string; hasPrev: boolean; hasNext: boolean; loading: boolean; onPrev: () => void; onNext: () => void }) {
  // aria-disabled (not disabled) keeps focus on the button when the last page is reached.
  const disabledClasses = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-surface'
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3">
      <p className="flex items-center gap-2 text-sm text-ink-2 tabular">
        {range}
        {loading ? <LoaderCircle aria-hidden className="size-4 animate-spin text-ink-3" /> : null}
      </p>
      <nav aria-label="Pagination" className="flex gap-2">
        <Button
          variant="secondary"
          size="sm"
          icon={<ChevronLeft aria-hidden className="size-4" />}
          aria-disabled={!hasPrev || undefined}
          onClick={() => hasPrev && onPrev()}
          className={disabledClasses}
        >
          Previous
        </Button>
        <Button variant="secondary" size="sm" aria-disabled={!hasNext || undefined} onClick={() => hasNext && onNext()} className={disabledClasses}>
          Next
          <ChevronRight aria-hidden className="size-4" />
        </Button>
      </nav>
    </div>
  )
}

function TableSkeleton() {
  return (
    <div className="flex flex-col gap-3 p-5">
      <span role="status" className="sr-only">
        Loading transactions…
      </span>
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  )
}
