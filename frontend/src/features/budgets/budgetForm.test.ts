import { describe, expect, it } from 'vitest'
import { ApiError } from '@/api/http'
import {
  BUDGET_MIN_MESSAGE,
  CreateBudgetFormSchema,
  DollarAmountSchema,
  availableCategories,
  centsToDollarInput,
  daysLeftInMonth,
  daysLeftLabel,
  isBudgetGone,
  levelForRatio,
  serverFieldErrors,
  suggestBudgets,
  suggestedLimitCents,
} from './budgetForm'

const messageFor = (input: string) => {
  const result = DollarAmountSchema.safeParse(input)
  return result.success ? null : result.error.issues[0]?.message
}

describe('DollarAmountSchema (FR-BUD-003)', () => {
  it('converts typed dollars to integer cents', () => {
    expect(DollarAmountSchema.parse('250')).toBe(25000)
    expect(DollarAmountSchema.parse('$1,250.50')).toBe(125050)
    expect(DollarAmountSchema.parse(' 19.9 ')).toBe(1990)
    expect(DollarAmountSchema.parse('.5')).toBe(50)
    expect(DollarAmountSchema.parse('1000000')).toBe(100_000_000)
  })

  it.each(['0', '0.00', '-5', '-0.01', '$-20'])('rejects %s as not greater than $0', (input) => {
    expect(messageFor(input)).toBe(BUDGET_MIN_MESSAGE)
  })

  it('requires a value, a number, at most 2 decimals, and at most $1,000,000', () => {
    expect(messageFor('')).toBe('Enter a monthly limit')
    expect(messageFor('   ')).toBe('Enter a monthly limit')
    expect(messageFor('abc')).toBe('Enter a dollar amount, like 250 or 250.50')
    expect(messageFor('1e3')).toBe('Enter a dollar amount, like 250 or 250.50')
    expect(messageFor('12.345')).toBe('Use dollars and cents only, like 250.50')
    expect(messageFor('0.001')).toBe('Use dollars and cents only, like 250.50')
    expect(messageFor('1000000.01')).toBe('Keep budgets at $1,000,000 or less')
  })

  it('requires a spending category in the create form', () => {
    const result = CreateBudgetFormSchema.safeParse({ category: '', amount: '100' })
    expect(result.success).toBe(false)
    expect(result.error?.issues.map((i) => i.message)).toEqual(['Choose a category'])
    expect(CreateBudgetFormSchema.safeParse({ category: 'income', amount: '100' }).success).toBe(false)
    expect(CreateBudgetFormSchema.parse({ category: 'travel', amount: '100' })).toEqual({ category: 'travel', amount: 10000 })
  })
})

describe('helpers', () => {
  it('maps server field names onto form fields', () => {
    const error = new ApiError(409, 'budget_exists', 'Duplicate', { category: ['Already budgeted'], limitCents: ['Too small'], other: ['x'] })
    expect(serverFieldErrors(error)).toEqual([
      ['category', 'Already budgeted'],
      ['amount', 'Too small'],
    ])
    expect(serverFieldErrors(new Error('nope'))).toEqual([])
    expect(serverFieldErrors(new ApiError(503, 'down', 'Down'))).toEqual([])
  })

  it('recognizes a budget that was already deleted elsewhere (404 not_found)', () => {
    expect(isBudgetGone(new ApiError(404, 'not_found', 'Budget not found.'))).toBe(true)
    expect(isBudgetGone(new ApiError(500, 'internal_error', 'Oops'))).toBe(false)
    expect(isBudgetGone(new Error('not_found'))).toBe(false)
  })

  it('pre-fills amounts without a "$" and without needless cents', () => {
    expect(centsToDollarInput(25000)).toBe('250')
    expect(centsToDollarInput(25050)).toBe('250.50')
    expect(centsToDollarInput(5)).toBe('0.05')
  })

  it('suggests ~110% of spending rounded up to the next $10', () => {
    expect(suggestedLimitCents(10000)).toBe(11000) // $100 → $110 exactly (no float drift to $120)
    expect(suggestedLimitCents(12345)).toBe(14000) // $123.45 × 1.1 = $135.80 → $140
    expect(suggestedLimitCents(1)).toBe(1000) // never below $10
  })

  it('picks the top unbudgeted spending categories', () => {
    const spending = [
      { category: 'housing' as const, amountCents: 150000 },
      { category: 'dining' as const, amountCents: 40000 },
      { category: 'transfer' as const, amountCents: 30000 },
      { category: 'groceries' as const, amountCents: 20000 },
      { category: 'travel' as const, amountCents: 10000 },
      { category: 'health' as const, amountCents: 5000 },
    ]
    expect(suggestBudgets(spending, ['dining']).map((s) => s.category)).toEqual(['housing', 'groceries', 'travel'])
    expect(suggestBudgets(spending, ['dining'])[0]).toEqual({ category: 'housing', spentCents: 150000, limitCents: 165000 })
    expect(availableCategories(['dining', 'housing'])).not.toContain('dining')
    expect(availableCategories(['dining', 'housing'])).toHaveLength(9)
  })

  it('counts the days left in a month the same way the AI tip does', () => {
    const oct7 = new Date(2026, 9, 7, 12)
    expect(daysLeftInMonth('2026-10', oct7)).toBe(24)
    expect(daysLeftInMonth('2026-10', new Date(2026, 9, 31, 9))).toBe(0)
    expect(daysLeftInMonth('2026-09', oct7)).toBe(0)
    expect(daysLeftInMonth('2026-11', oct7)).toBe(30)
    expect(daysLeftInMonth('2028-02', new Date(2028, 1, 1))).toBe(28) // leap year
    expect(daysLeftLabel(24)).toBe('24 days left this month')
    expect(daysLeftLabel(1)).toBe('1 day left this month')
    expect(daysLeftLabel(0)).toBe('Last day of the month')
  })

  it('uses the 95% threshold for aggregate levels', () => {
    expect(levelForRatio(0.5)).toBe('ok')
    expect(levelForRatio(0.95)).toBe('warning')
    expect(levelForRatio(1)).toBe('exceeded')
  })
})
