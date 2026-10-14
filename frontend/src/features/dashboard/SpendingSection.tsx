import type { UseQueryResult } from '@tanstack/react-query'
import { Layers, ReceiptText, TriangleAlert } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { errorMessage } from '@/api/http'
import type { Summary, SummaryRange } from '@/api/schemas'
import { CategoryLabel } from '@/components/category'
import { categoryLabel } from '@/components/categoryMeta'
import { BarList } from '@/components/charts/BarList'
import { ChartCard } from '@/components/charts/ChartCard'
import { Money } from '@/components/Money'
import { StatTile } from '@/components/StatTile'
import { Term } from '@/components/Term'
import { Card } from '@/components/ui/Card'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { cn } from '@/lib/cn'
import { formatMoney, formatPercent } from '@/lib/format'
import { RangeFilter } from './RangeFilter'
import { RANGE_PHRASE } from './ranges'
import { type SpendingRow, foldCategories, spendingRowLabel } from './spending'

const whole = (cents: number) => formatMoney(cents, { whole: true })

function Note({ children }: { children: ReactNode }) {
  return <span className="text-sm">{children}</span>
}

function BarLabel({ row }: { row: SpendingRow }) {
  if (row.kind === 'category') return <CategoryLabel category={row.category} />
  return (
    <span className="inline-flex items-center gap-2">
      <Layers aria-hidden className="size-4 shrink-0 text-ink-3" />
      <span>{spendingRowLabel(row)}</span>
    </span>
  )
}

/** The table twin names every category a fold stands for. */
function TableLabel({ row }: { row: SpendingRow }) {
  if (row.kind === 'category') return spendingRowLabel(row)
  return (
    <>
      {spendingRowLabel(row)}
      <span className="block text-ink-3">{row.categories.map(categoryLabel).join(', ')}</span>
    </>
  )
}

function LeftOverNote({ incomeCents, spendingCents }: { incomeCents: number; spendingCents: number }) {
  if (spendingCents > incomeCents) {
    return (
      <span className="inline-flex items-start gap-1.5 text-sm font-medium text-warn">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
        You spent more than came in
      </span>
    )
  }
  if (incomeCents <= 0) return <Note>No income recorded in this period</Note>
  return (
    <Note>
      Your <Term term="savings rate">savings rate</Term>: {formatPercent((incomeCents - spendingCents) / incomeCents)}
    </Note>
  )
}

function SpendingBody({ summary, updating }: { summary: Summary; updating: boolean }) {
  // Describe the data on screen (summary.range), which lags the selection while the next range loads.
  const phrase = RANGE_PHRASE[summary.range]
  const rows = foldCategories(summary.spendingByCategory)
  const total = summary.spendingCents
  const share = (cents: number) => (total > 0 ? formatPercent(cents / total) : '—')

  return (
    <div aria-busy={updating || undefined} className={cn('grid gap-4 transition-opacity xl:grid-cols-3', updating && 'opacity-60')}>
      <div className="grid gap-4 sm:grid-cols-3 xl:grid-cols-1 xl:content-start">
        <StatTile label="Money in" value={<Money cents={summary.incomeCents} whole />} footnote={<Note>Income such as paychecks</Note>} />
        <StatTile
          label="Money out"
          value={<Money cents={summary.spendingCents} whole />}
          footnote={<Note>Spending, not counting moves between your own accounts</Note>}
        />
        <StatTile
          label="Left over"
          value={<Money cents={summary.incomeCents - summary.spendingCents} whole tone="signed" />}
          footnote={<LeftOverNote incomeCents={summary.incomeCents} spendingCents={summary.spendingCents} />}
        />
      </div>

      <ChartCard
        className="xl:col-span-2"
        headingLevel="h3"
        title="Spending by category"
        description={`${whole(total)} spent ${phrase}`}
        table={{
          caption: `Spending by category ${phrase}`,
          columns: ['Category', 'Amount', 'Share of spending'],
          rows: [...rows.map((r) => [<TableLabel key={r.key} row={r} />, whole(r.amountCents), share(r.amountCents)]), ['Total', whole(total), total > 0 ? '100%' : '—']],
        }}
      >
        {rows.length ? (
          <BarList
            label={`Spending by category ${phrase}`}
            items={rows.map((r) => ({ key: r.key, label: <BarLabel row={r} />, value: r.amountCents, display: whole(r.amountCents) }))}
          />
        ) : (
          <EmptyState icon={<ReceiptText aria-hidden />} title="No spending in this period">
            Nothing was spent {phrase}. Try a longer time range.
          </EmptyState>
        )}
      </ChartCard>
    </div>
  )
}

/**
 * Range-scoped money in/out (Scope FR7). The range filter sits in one row ABOVE everything it
 * scopes and stays mounted through loading and errors, so a range that fails to load can be
 * retried or swapped for another. While a new range loads, the previous numbers stay on screen,
 * dimmed (keepPreviousData).
 */
export function SpendingSection({ query, range, onRangeChange }: { query: UseQueryResult<Summary>; range: SummaryRange; onRangeChange: (range: SummaryRange) => void }) {
  const headingId = useId()
  const updating = query.isPlaceholderData

  let body: ReactNode
  if (query.data) body = <SpendingBody summary={query.data} updating={updating} />
  else if (query.isError)
    body = (
      <Card>
        <ErrorState title={`We couldn’t load spending ${RANGE_PHRASE[range]}`} message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      </Card>
    )
  else body = <Skeleton className="h-80" />

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h2 id={headingId} className="text-lg font-semibold text-ink">
            Spending and income
          </h2>
          <p className="mt-0.5 text-sm text-ink-2">Totals and categories for the time range you pick</p>
        </div>
        <RangeFilter label="Time range" value={range} onChange={onRangeChange} busy={updating} />
      </div>
      {body}
    </section>
  )
}
