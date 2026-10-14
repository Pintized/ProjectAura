import { describe, expect, it } from 'vitest'
import { budgetAlertCopy } from './budgetAlertCopy'
import { firstName, greeting, timeOfDay } from './greeting'
import { isSummaryRange } from './ranges'
import { type CategoryTotal, type SpendingRow, foldCategories, spendingRowLabel } from './spending'

describe('foldCategories', () => {
  const rows = (pairs: Array<[CategoryTotal['category'], number]>): CategoryTotal[] =>
    pairs.map(([category, amountCents]) => ({ category, amountCents }))
  const labels = (input: CategoryTotal[]) => foldCategories(input).map(spendingRowLabel)

  it('keeps a short list as it is, largest first, with the real "Other" last', () => {
    const out = foldCategories(rows([['dining', 100], ['other', 500], ['housing', 900]]))
    expect(out.map((r) => r.kind === 'category' && r.category)).toEqual(['housing', 'dining', 'other'])
    expect(out.every((r) => r.kind === 'category')).toBe(true)
  })

  it('never folds a single leftover category: 8 named categories all keep their names', () => {
    // The demo's 30-day view: 8 categories and no real "other".
    const input = rows([
      ['housing', 129500],
      ['groceries', 54171],
      ['dining', 43889],
      ['shopping', 33582],
      ['transportation', 20632],
      ['utilities', 18286],
      ['subscriptions', 7796],
      ['entertainment', 2909],
    ])
    expect(labels(input)).toEqual(['Housing', 'Groceries', 'Dining out', 'Shopping', 'Transportation', 'Utilities', 'Subscriptions', 'Entertainment'])
    expect(labels(input)).not.toContain('Other')
  })

  it('shows a lone real "Other" by its own name after the top 7', () => {
    const input = rows([
      ['housing', 1000],
      ['other', 950],
      ['groceries', 900],
      ['dining', 800],
      ['transportation', 700],
      ['utilities', 600],
      ['shopping', 500],
      ['health', 400],
    ])
    const out = labels(input)
    expect(out).toHaveLength(8)
    expect(out.at(-1)).toBe('Other')
  })

  it('combines two or more leftovers into one row that is never labelled "Other"', () => {
    const input = rows([
      ['housing', 1000],
      ['other', 950],
      ['groceries', 900],
      ['dining', 800],
      ['transportation', 700],
      ['utilities', 600],
      ['shopping', 500],
      ['health', 400],
      ['travel', 300],
      ['entertainment', 200],
    ])
    const out = foldCategories(input)
    expect(out).toHaveLength(8)
    expect(out.slice(0, 7).map((r) => r.kind === 'category' && r.category)).toEqual(['housing', 'groceries', 'dining', 'transportation', 'utilities', 'shopping', 'health'])
    expect(out[7]).toEqual({ kind: 'fold', key: 'fold', categories: ['travel', 'entertainment', 'other'], amountCents: 300 + 200 + 950 })
    expect(spendingRowLabel(out[7] as SpendingRow)).toBe('3 more categories')
    expect(out.map(spendingRowLabel)).not.toContain('Other')
    // Nothing is lost by folding.
    expect(out.reduce((s, r) => s + r.amountCents, 0)).toBe(input.reduce((s, r) => s + r.amountCents, 0))
  })

  it('drops zero rows', () => {
    expect(foldCategories(rows([['dining', 0]]))).toEqual([])
  })
})

describe('budgetAlertCopy', () => {
  it('describes an over-budget category with the amount over', () => {
    expect(budgetAlertCopy({ level: 'exceeded', spentCents: 46_250, limitCents: 40_000 })).toEqual({
      title: 'Over budget',
      detail: '$62.50 over your $400 budget this month.',
    })
    expect(budgetAlertCopy({ level: 'exceeded', spentCents: 52_000, limitCents: 40_000 }).detail).toBe('$120 over your $400 budget this month.')
  })

  it('shows cents instead of "$0 over" for a small overage', () => {
    expect(budgetAlertCopy({ level: 'exceeded', spentCents: 40_040, limitCents: 40_000 }).detail).toBe('$0.40 over your $400 budget this month.')
  })

  it('says the budget is used up when spending equals the limit', () => {
    expect(budgetAlertCopy({ level: 'exceeded', spentCents: 40_000, limitCents: 40_000 })).toEqual({
      title: 'Budget used up',
      detail: 'you’ve spent all of your $400 budget this month.',
    })
  })

  it('never shows a warning as 100%, and never rounds spending up to the limit', () => {
    const copy = budgetAlertCopy({ level: 'warning', spentCents: 39_840, limitCents: 40_000 })
    expect(copy.title).toBe('Close to limit')
    expect(copy.detail).toBe('99% of your $400 budget used this month ($398.40 spent).')
    expect(budgetAlertCopy({ level: 'warning', spentCents: 38_000, limitCents: 40_000 }).detail).toBe('95% of your $400 budget used this month ($380 spent).')
  })
})

describe('greeting', () => {
  it('uses the time of day and the first name', () => {
    expect(greeting('Jordan Rivera', new Date(2026, 9, 7, 9))).toBe('Good morning, Jordan')
    expect(greeting('  Sam  ', new Date(2026, 9, 7, 13))).toBe('Good afternoon, Sam')
    expect(greeting('', new Date(2026, 9, 7, 20))).toBe('Good evening')
  })
  it('handles the edges of each period', () => {
    expect(timeOfDay(4)).toBe('Good evening')
    expect(timeOfDay(5)).toBe('Good morning')
    expect(timeOfDay(12)).toBe('Good afternoon')
    expect(timeOfDay(17)).toBe('Good evening')
    expect(firstName(undefined)).toBeNull()
  })
})

describe('isSummaryRange', () => {
  it('accepts only known ranges', () => {
    expect(isSummaryRange('90d')).toBe(true)
    expect(isSummaryRange('1w')).toBe(false)
  })
})
