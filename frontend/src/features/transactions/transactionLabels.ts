import type { Transaction } from '@/api/schemas'
import { formatDate, formatMoney } from '@/lib/format'

/** The name people know a transaction by: the cleaned-up merchant name, else the bank's description. */
export function merchantOf(t: Pick<Transaction, 'merchantName' | 'description'>): string {
  return t.merchantName ?? t.description
}

/**
 * Accessible name for a row's category picker, e.g. "Category for FreshMart, Oct 3, 2026, −$42.10".
 * The merchant alone isn't enough: one page often lists the same merchant several times (a regular
 * coffee shop, payroll, monthly bills), and a screen reader's list of form controls would then show
 * identical entries with no way to tell which transaction each one changes (NFR-UI-002).
 */
export function categoryControlLabel(t: Pick<Transaction, 'merchantName' | 'description' | 'date' | 'amountCents'>): string {
  return `Category for ${merchantOf(t)}, ${formatDate(t.date)}, ${formatMoney(t.amountCents, { signed: true })}`
}
