/**
 * Display formatting. The API sends money as integer **cents** (see docs/API_CONTRACT.md),
 * so floating-point drift never reaches the UI. Convert to dollars only at display time.
 */

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const usdWhole = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
})
const usdCompact = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 1,
})

export interface MoneyFormatOptions {
  /** Drop cents: $1,234 */
  whole?: boolean
  /** Compact notation: $12.9K */
  compact?: boolean
  /** Always show a sign: +$12.00 / −$12.00 */
  signed?: boolean
}

export function formatMoney(cents: number, opts: MoneyFormatOptions = {}): string {
  const dollars = cents / 100
  const fmt = opts.compact ? usdCompact : opts.whole ? usdWhole : usd
  const body = fmt.format(Math.abs(dollars))
  if (dollars < 0) return `−${body}` // U+2212 minus sign reads better than a hyphen
  if (opts.signed && dollars > 0) return `+${body}`
  return body
}

/**
 * Whole percent used, rounded DOWN (0.946 → 94, 1.3 → 130). `ratio * 100` can land a hair under
 * a whole number in floating point (0.29 * 100 = 28.999999999999996), which a bare floor would
 * turn into 28. Snapping to 12 significant digits first removes that error and nothing else: a
 * real spent/limit ratio from integer cents is never that close to a boundary without being on it.
 * Rounding to fewer decimals instead would read 0.99996 as "100%" while the budget is still under.
 */
export function percentUsed(ratio: number): number {
  return Math.floor(Number((ratio * 100).toPrecision(12)))
}

/**
 * Budget usage rounded DOWN to a whole percent, so the label never reaches the alert threshold
 * before the status does (94.6% shows "94%", not a "95%" that's still "On track"), and exact
 * percents stay exact ($29.00 of $100.00 shows "29%").
 */
export function formatPercentUsed(ratio: number): string {
  return formatPercent(percentUsed(ratio) / 100)
}

/** Share or fund quantities: up to 3 decimals, grouped (1,234.567). */
export function formatQuantity(value: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(value)
}

/** 0.953 → "95%" (or "95.3%" with digits=1). */
export function formatPercent(ratio: number, digits = 0): string {
  return new Intl.NumberFormat('en-US', {
    style: 'percent',
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  }).format(ratio)
}

/** Parse "YYYY-MM-DD" as a local calendar date (not UTC midnight, which can shift the day). */
export function parseDateOnly(value: string): Date {
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1)
}

export function formatDate(value: string | Date, style: 'short' | 'medium' | 'long' = 'medium'): string {
  const date = typeof value === 'string' ? (value.length === 10 ? parseDateOnly(value) : new Date(value)) : value
  const options: Intl.DateTimeFormatOptions =
    style === 'short'
      ? { month: 'short', day: 'numeric' }
      : style === 'long'
        ? { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }
        : { month: 'short', day: 'numeric', year: 'numeric' }
  return new Intl.DateTimeFormat('en-US', options).format(date)
}

export function formatDateTime(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

/** "2026-10" → "Oct 2026" (or "Oct" with short=true). */
export function formatMonth(yyyyMm: string, short = false): string {
  const [y, m] = yyyyMm.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', short ? { month: 'short' } : { month: 'short', year: 'numeric' }).format(
    new Date(y ?? 1970, (m ?? 1) - 1, 1),
  )
}

/** "just now", "5 minutes ago", "3 hours ago", "2 days ago". */
export function formatRelative(value: string | Date, now: Date = new Date()): string {
  const date = typeof value === 'string' ? new Date(value) : value
  const seconds = Math.round((date.getTime() - now.getTime()) / 1000)
  const abs = Math.abs(seconds)
  const rtf = new Intl.RelativeTimeFormat('en-US', { numeric: 'auto' })
  if (abs < 45) return 'just now'
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), 'minute')
  if (abs < 86_400) return rtf.format(Math.round(seconds / 3600), 'hour')
  if (abs < 30 * 86_400) return rtf.format(Math.round(seconds / 86_400), 'day')
  return formatDate(date)
}

/** Dollars (as typed by a user, e.g. "200" or "1,250.50") → integer cents, or null if invalid. */
export function dollarsToCents(input: string | number): number | null {
  const n = typeof input === 'number' ? input : Number(String(input).replace(/[$,\s]/g, ''))
  if (!Number.isFinite(n)) return null
  return Math.round(n * 100)
}
