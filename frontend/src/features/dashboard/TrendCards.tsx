import { ChartLine } from 'lucide-react'
import type { Summary } from '@/api/schemas'
import { CashflowChart } from '@/components/charts/CashflowChart'
import { ChartCard } from '@/components/charts/ChartCard'
import { TrendChart } from '@/components/charts/TrendChart'
import { Term } from '@/components/Term'
import { EmptyState, Skeleton } from '@/components/ui/Feedback'
import { formatDate, formatMoney, formatMonth } from '@/lib/format'

/** Net worth over time (Scope FR6). Weekly points for the last 26 weeks, independent of the range filter. */
export function NetWorthCard({ history }: { history: Summary['netWorthHistory'] }) {
  const first = history[0]
  return (
    <ChartCard
      title="Net worth over time"
      description={first ? `Weekly since ${formatDate(first.date)}` : 'Weekly'}
      table={{
        caption: 'Net worth by week',
        columns: ['Week of', 'Net worth'],
        rows: history.map((p) => [formatDate(p.date), formatMoney(p.netWorthCents)]),
      }}
    >
      {history.length >= 2 ? (
        // 272 px = the cash-flow card's legend row + its 240 px chart, so the two cards share a row without dead space.
        <TrendChart label="Net worth by week" height={272} data={history.map((p) => ({ date: p.date, valueCents: p.netWorthCents }))} />
      ) : (
        <EmptyState icon={<ChartLine aria-hidden />} title="Not enough history yet">
          Check back in a week or two to see how your net worth changes.
        </EmptyState>
      )}
    </ChartCard>
  )
}

/** Income vs spending by calendar month (Scope FR7), last 6 months including this one so far. */
export function CashflowCard({ cashflow }: { cashflow: Summary['cashflow'] }) {
  return (
    <ChartCard
      title="Income vs spending by month"
      description={
        <>
          Your <Term term="cash flow">cash flow</Term> for the last 6 months, including this month so far
        </>
      }
      table={{
        caption: 'Income and spending by month',
        columns: ['Month', 'Income', 'Spending', 'Difference'],
        rows: cashflow.map((m) => [
          formatMonth(m.month),
          formatMoney(m.incomeCents, { whole: true }),
          formatMoney(m.spendingCents, { whole: true }),
          formatMoney(m.incomeCents - m.spendingCents, { whole: true, signed: true }),
        ]),
      }}
    >
      {cashflow.length ? (
        <CashflowChart data={cashflow} />
      ) : (
        <EmptyState icon={<ChartLine aria-hidden />} title="No monthly history yet">
          Once your accounts have a month of activity, you&rsquo;ll see income and spending side by side here.
        </EmptyState>
      )}
    </ChartCard>
  )
}

export function TrendCardsSkeleton() {
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Skeleton className="h-80" />
      <Skeleton className="h-80" />
    </div>
  )
}
