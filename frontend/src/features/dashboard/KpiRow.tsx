import { Minus, TrendingDown, TrendingUp } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Summary } from '@/api/schemas'
import { Money } from '@/components/Money'
import { StatTile } from '@/components/StatTile'
import { Term } from '@/components/Term'
import { Skeleton } from '@/components/ui/Feedback'
import { cn } from '@/lib/cn'
import { formatDate, formatMoney } from '@/lib/format'

/** Footnotes at a readable 14px (StatTile defaults to 12px). */
function Note({ children }: { children: ReactNode }) {
  return <span className="text-sm">{children}</span>
}

/** "Up $1,240 since Apr 8, 2026", with an icon and words, so direction is never color alone. */
function NetWorthChange({ summary }: { summary: Summary }) {
  const first = summary.netWorthHistory[0]
  if (!first) return null
  const delta = summary.netWorthCents - first.netWorthCents
  const since = formatDate(first.date)
  // Under a dollar rounds to "$0", so call it unchanged.
  const flat = Math.abs(delta) < 100
  const Icon = flat ? Minus : delta > 0 ? TrendingUp : TrendingDown
  const text = flat
    ? `About the same as on ${since}`
    : `${delta > 0 ? 'Up' : 'Down'} ${formatMoney(Math.abs(delta), { whole: true })} since ${since}`
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-sm font-medium', flat ? 'text-ink-2' : delta > 0 ? 'text-good' : 'text-bad')}>
      <Icon aria-hidden className="size-4 shrink-0" />
      {text}
    </span>
  )
}

const GRID = 'grid gap-4 sm:grid-cols-3 xl:grid-cols-[minmax(0,1.5fr)_repeat(3,minmax(0,1fr))]'

/** Scope FR6: net worth plus where it sits (cash, investments, card debt). Whole dollars keep the row scannable. */
export function KpiRow({ summary }: { summary: Summary }) {
  return (
    <section aria-label="Your balances" className={GRID}>
      <StatTile
        hero
        className="flex flex-col justify-center sm:col-span-3 xl:col-span-1"
        label={<Term term="net worth">Net worth</Term>}
        value={<Money cents={summary.netWorthCents} whole />}
        footnote={<NetWorthChange summary={summary} />}
      />
      <StatTile label="Cash" value={<Money cents={summary.cashCents} whole />} footnote={<Note>In checking and savings</Note>} />
      <StatTile
        label="Investments"
        value={<Money cents={summary.investmentsCents} whole />}
        footnote={<Note>Current value of your investment accounts</Note>}
      />
      <StatTile label="Owed on credit cards" value={<Money cents={summary.debtCents} whole />} footnote={<Note>Current card balances</Note>} />
    </section>
  )
}

export function KpiRowSkeleton() {
  return (
    <div className={GRID}>
      <Skeleton className="h-36 sm:col-span-3 xl:col-span-1" />
      <Skeleton className="h-36" />
      <Skeleton className="h-36" />
      <Skeleton className="h-36" />
    </div>
  )
}
