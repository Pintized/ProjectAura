import { CATEGORY_IDS, type CategoryId, type TransactionQuery } from '@/api/schemas'

/**
 * Transactions filters live in the URL (?search=&accountId=&category=&from=&to=&page=) so a
 * filtered view can be bookmarked, shared, or linked to from elsewhere, e.g. a budget's
 * "see transactions" link to /transactions?category=dining. Param names match TransactionQuery.
 */
export interface TransactionFilters {
  search: string
  accountId: string
  category: CategoryId | ''
  from: string
  to: string
  page: number
}

export const EMPTY_FILTERS: TransactionFilters = { search: '', accountId: '', category: '', from: '', to: '', page: 1 }

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

export function isCategoryId(value: string): value is CategoryId {
  return (CATEGORY_IDS as readonly string[]).includes(value)
}

/** Read filters from the URL, ignoring anything malformed rather than failing. */
export function readFilters(params: URLSearchParams): TransactionFilters {
  const category = params.get('category') ?? ''
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  const page = Number(params.get('page'))
  return {
    search: params.get('search')?.trim() ?? '',
    accountId: params.get('accountId') ?? '',
    category: isCategoryId(category) ? category : '',
    from: DATE_ONLY.test(from) ? from : '',
    to: DATE_ONLY.test(to) ? to : '',
    page: Number.isInteger(page) && page > 1 ? page : 1,
  }
}

/**
 * Apply a change to the URL params. Empty values are removed so URLs stay short, and any
 * filter change resets to page 1 (page N of the old results means nothing for the new ones).
 */
export function writeFilters(prev: URLSearchParams, patch: Partial<TransactionFilters>): URLSearchParams {
  const next = new URLSearchParams(prev)
  for (const [key, value] of Object.entries(patch)) {
    if (value === '' || value === undefined || (key === 'page' && value === 1)) next.delete(key)
    else next.set(key, String(value))
  }
  if (!('page' in patch)) next.delete('page')
  return next
}

export function hasActiveFilters(filters: TransactionFilters): boolean {
  return Boolean(filters.search || filters.accountId || filters.category || filters.from || filters.to)
}

/** The filters as an API query (page is passed to the table separately). */
export function toQuery(filters: TransactionFilters): TransactionQuery {
  return {
    search: filters.search || undefined,
    accountId: filters.accountId || undefined,
    category: filters.category || undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
  }
}
