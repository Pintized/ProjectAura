import type { BudgetStatus } from '@/api/schemas'
import { formatMoney, formatPercentUsed } from '@/lib/format'

/** Whole dollars when the amount is whole, cents otherwise, so "$0 over" or "$400 spent of $400" can't happen. */
const amount = (cents: number) => formatMoney(cents, { whole: cents % 100 === 0 })

/**
 * Title and sentence (after the category name) for a budget alert. Boundaries never round into
 * a contradiction: a warning never reads "100%", and an exceeded budget never reads "$0 over".
 */
export function budgetAlertCopy(budget: Pick<BudgetStatus, 'level' | 'spentCents' | 'limitCents'>): { title: string; detail: string } {
  const limit = amount(budget.limitCents)
  if (budget.level === 'exceeded') {
    const over = budget.spentCents - budget.limitCents
    // The server marks a budget exceeded once spending reaches the limit (ratio ≥ 1).
    return over > 0
      ? { title: 'Over budget', detail: `${amount(over)} over your ${limit} budget this month.` }
      : { title: 'Budget used up', detail: `you’ve spent all of your ${limit} budget this month.` }
  }
  // Round down from cents, so a warning (still under the limit) never reads "100%".
  return {
    title: 'Close to limit',
    detail: `${formatPercentUsed(budget.spentCents / budget.limitCents)} of your ${limit} budget used this month (${amount(budget.spentCents)} spent).`,
  }
}
