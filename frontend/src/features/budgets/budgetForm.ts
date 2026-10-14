/**
 * Budget form schemas and pure helpers (UC-BUD-01, FR-BUD-003, DATA-BUD). Kept out of the
 * component files so they can be unit-tested and so those files only export components.
 */
import { z } from 'zod'
import { isApiError } from '@/api/http'
import { type BudgetStatus, type CategoryId, SPENDING_CATEGORY_IDS, type SpendingCategoryId } from '@/api/schemas'
import { BUDGET_ALERT_THRESHOLD } from '@/lib/constants'
import { dollarsToCents } from '@/lib/format'

/** FR-BUD-003 / UC-BUD-01 alt flow 2a. Same wording as the contract's BudgetLimitCentsSchema. */
export const BUDGET_MIN_MESSAGE = 'Budget must be greater than $0'
/** Upper bound that catches an extra zero or two typed by mistake. */
export const MAX_BUDGET_CENTS = 100_000_000 // $1,000,000

const DOLLAR_PATTERN = /^-?(\d+\.?\d*|\.\d+)$/

/**
 * A dollar amount as the user typed it ("250", "1,250.50", "$300") → integer cents.
 * Rejects 0 and negatives BEFORE any request is sent, so no partial record can be created
 * (FR-BUD-003). Validation order puts the most helpful message first.
 */
export const DollarAmountSchema = z.string().transform((raw, ctx): number => {
  const fail = (message: string) => {
    ctx.addIssue({ code: 'custom', message })
    return z.NEVER
  }
  const value = raw.replace(/[$,\s]/g, '')
  if (!value) return fail('Enter a monthly limit')
  if (!DOLLAR_PATTERN.test(value)) return fail('Enter a dollar amount, like 250 or 250.50')
  if (Number(value) <= 0) return fail(BUDGET_MIN_MESSAGE)
  if ((value.split('.')[1] ?? '').length > 2) return fail('Use dollars and cents only, like 250.50')
  const cents = dollarsToCents(value)
  if (cents === null) return fail('Enter a dollar amount, like 250 or 250.50')
  if (cents > MAX_BUDGET_CENTS) return fail('Keep budgets at $1,000,000 or less')
  return cents
})

const CategoryFieldSchema = z
  .string()
  .min(1, 'Choose a category')
  .pipe(z.enum(SPENDING_CATEGORY_IDS, { error: 'Choose a category' }))

export const CreateBudgetFormSchema = z.object({ category: CategoryFieldSchema, amount: DollarAmountSchema })
export type CreateBudgetFormInput = z.input<typeof CreateBudgetFormSchema>
export type CreateBudgetFormOutput = z.output<typeof CreateBudgetFormSchema>

export const EditBudgetFormSchema = z.object({ amount: DollarAmountSchema })
export type EditBudgetFormInput = z.input<typeof EditBudgetFormSchema>
export type EditBudgetFormOutput = z.output<typeof EditBudgetFormSchema>

export type BudgetFormField = 'category' | 'amount'

/** Server field names (the API contract) → form field names. */
const SERVER_TO_FORM_FIELD: Record<string, BudgetFormField> = { limitCents: 'amount', category: 'category' }

/** First message per form field from a 422/409 `fieldErrors` body, e.g. 409 budget_exists → category. */
export function serverFieldErrors(error: unknown): Array<[BudgetFormField, string]> {
  if (!isApiError(error) || !error.fieldErrors) return []
  const mapped: Array<[BudgetFormField, string]> = []
  for (const [field, messages] of Object.entries(error.fieldErrors)) {
    const target = SERVER_TO_FORM_FIELD[field]
    const message = messages[0]
    if (target && message) mapped.push([target, message])
  }
  return mapped
}

/**
 * 404 not_found from PATCH/DELETE /budgets/:id: the budget was already deleted elsewhere (another
 * tab or device), so the cached list is out of date.
 */
export function isBudgetGone(error: unknown): boolean {
  return isApiError(error) && error.code === 'not_found'
}

/** Pre-fills an amount input from cents: 25000 → "250", 25050 → "250.50". */
export function centsToDollarInput(cents: number): string {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2)
}

/** About 110% of recent spending, rounded up to the next $10 (integer math avoids float drift). */
export function suggestedLimitCents(spentCents: number): number {
  return Math.max(1000, Math.ceil((spentCents * 11) / 10_000) * 1000)
}

export function isSpendingCategory(category: CategoryId): category is SpendingCategoryId {
  return (SPENDING_CATEGORY_IDS as readonly CategoryId[]).includes(category)
}

/** Spending categories that don't have a budget yet (one budget per category, DATA-BUD). */
export function availableCategories(budgeted: readonly CategoryId[]): SpendingCategoryId[] {
  return SPENDING_CATEGORY_IDS.filter((c) => !budgeted.includes(c))
}

export interface BudgetSuggestion {
  category: SpendingCategoryId
  spentCents: number
  limitCents: number
}

/** Top unbudgeted categories by recent spending (input is already sorted descending). */
export function suggestBudgets(
  spendingByCategory: ReadonlyArray<{ category: CategoryId; amountCents: number }>,
  budgeted: readonly CategoryId[],
  limit = 3,
): BudgetSuggestion[] {
  const out: BudgetSuggestion[] = []
  for (const { category, amountCents } of spendingByCategory) {
    if (out.length >= limit) break
    if (amountCents <= 0 || !isSpendingCategory(category) || budgeted.includes(category)) continue
    out.push({ category, spentCents: amountCents, limitCents: suggestedLimitCents(amountCents) })
  }
  return out
}

/** "YYYY-MM" for the user's current local month. */
export function currentMonthKey(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

/**
 * Whole days remaining after today in `month` ("YYYY-MM"). Matches how the AI tip counts
 * them, so the card and the tip never disagree. 0 for past months and the last day.
 */
export function daysLeftInMonth(month: string, now = new Date()): number {
  const [year, monthNumber] = month.split('-').map(Number)
  if (!year || !monthNumber) return 0
  const daysInMonth = new Date(year, monthNumber, 0).getDate()
  const target = year * 12 + (monthNumber - 1)
  const current = now.getFullYear() * 12 + now.getMonth()
  if (target < current) return 0
  if (target > current) return daysInMonth
  return daysInMonth - now.getDate()
}

export function daysLeftLabel(days: number): string {
  if (days <= 0) return 'Last day of the month'
  return days === 1 ? '1 day left this month' : `${days} days left this month`
}

const LEVEL_ORDER: Record<BudgetStatus['level'], number> = { exceeded: 0, warning: 1, ok: 2 }

/** Budgets that need attention first; otherwise keep the server's order. */
export function sortBySeverity(items: readonly BudgetStatus[]): BudgetStatus[] {
  return [...items].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level])
}

/** Client-side level for aggregates, using the same thresholds the server uses per budget. */
export function levelForRatio(ratio: number): BudgetStatus['level'] {
  return ratio >= 1 ? 'exceeded' : ratio >= BUDGET_ALERT_THRESHOLD ? 'warning' : 'ok'
}
