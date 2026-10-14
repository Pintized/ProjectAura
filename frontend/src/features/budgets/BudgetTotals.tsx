import { useId } from 'react'
import type { BudgetStatus } from '@/api/schemas'
import { Money } from '@/components/Money'
import { StatTile } from '@/components/StatTile'
import { Meter } from '@/components/ui/Meter'
import { formatMonth, formatPercentUsed } from '@/lib/format'
import { daysLeftInMonth, daysLeftLabel, levelForRatio } from './budgetForm'

/** Summary row: total budgeted vs total spent this month, across every budget. */
export function BudgetTotals({ items, month }: { items: readonly BudgetStatus[]; month: string }) {
  const headingId = useId()
  const limitCents = items.reduce((sum, b) => sum + b.limitCents, 0)
  const spentCents = items.reduce((sum, b) => sum + b.spentCents, 0)
  const remaining = limitCents - spentCents
  const ratio = limitCents > 0 ? spentCents / limitCents : 0
  const count = items.length
  // Rounded down like each budget card, so 94.6% never reads "95%" beside an "on track" meter.
  const usedLabel = `${formatPercentUsed(ratio)} of your total budget`

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="sr-only">
        Totals for {formatMonth(month)}
      </h2>
      <div className="grid gap-4 sm:grid-cols-3">
        <StatTile label="Total budgeted" value={<Money cents={limitCents} />} footnote={count === 1 ? 'Across 1 budget' : `Across ${count} budgets`} />
        {/* Sums budgeted categories only, so say so: it won't match the dashboard's all-spending total. */}
        <StatTile
          label="Spent in budgeted categories"
          value={<Money cents={spentCents} />}
          footnote={
            <div className="flex flex-col gap-2">
              <Meter ratio={ratio} level={levelForRatio(ratio)} label="All budgets used" valueText={usedLabel} />
              <span>{usedLabel}</span>
            </div>
          }
        />
        <StatTile
          label={remaining < 0 ? 'Over your total budget by' : 'Left to spend'}
          value={<Money cents={Math.abs(remaining)} />}
          footnote={daysLeftLabel(daysLeftInMonth(month))}
        />
      </div>
    </section>
  )
}
