import type { CategoryId } from '@/api/schemas'
import { categoryLabel } from '@/components/categoryMeta'

export interface CategoryTotal {
  category: CategoryId
  amountCents: number
}

/** One bar in the spending chart: a real category, or the fold that combines what's left. */
export type SpendingRow =
  | { kind: 'category'; key: string; category: CategoryId; amountCents: number }
  | { kind: 'fold'; key: string; categories: CategoryId[]; amountCents: number }

/** Dataviz: never more than 7 named bars before the remainder is combined. */
export const TOP_CATEGORIES = 7

const asRow = (r: CategoryTotal): SpendingRow => ({ kind: 'category', key: r.category, category: r.category, amountCents: r.amountCents })

/**
 * Categories largest first, with the real "Other" category last like any catch-all. Past the
 * top `max`, two or more leftovers combine into one "N more categories" row (never labelled
 * "Other", so it can't be mistaken for that category). A single leftover keeps its own name,
 * since folding it would only hide what it is.
 */
export function foldCategories(rows: readonly CategoryTotal[], max = TOP_CATEGORIES): SpendingRow[] {
  const sorted = rows.filter((r) => r.amountCents > 0).sort((a, b) => b.amountCents - a.amountCents)
  const ordered = [...sorted.filter((r) => r.category !== 'other'), ...sorted.filter((r) => r.category === 'other')]
  if (ordered.length <= max + 1) return ordered.map(asRow)

  const rest = ordered.slice(max)
  return [
    ...ordered.slice(0, max).map(asRow),
    { kind: 'fold', key: 'fold', categories: rest.map((r) => r.category), amountCents: rest.reduce((sum, r) => sum + r.amountCents, 0) },
  ]
}

/** The same words in the bar and in its table twin. */
export function spendingRowLabel(row: SpendingRow): string {
  return row.kind === 'category' ? categoryLabel(row.category) : `${row.categories.length} more categories`
}
