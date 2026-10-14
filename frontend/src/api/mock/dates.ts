/** Date helpers for the mock backend. Calendar dates are local "YYYY-MM-DD" strings. */
const pad = (n: number) => String(n).padStart(2, '0')

export function toDateOnly(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
export function toMonth(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}
export function addDays(d: Date, days: number): Date {
  const out = new Date(d)
  out.setDate(out.getDate() + days)
  return out
}
export function addMonths(d: Date, months: number): Date {
  const out = new Date(d.getFullYear(), d.getMonth() + months, 1)
  return out
}
export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}
export function daysInMonth(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
}
/** Days between two YYYY-MM-DD strings (b − a). */
export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number)
  const [by, bm, bd] = b.split('-').map(Number)
  const ta = Date.UTC(ay ?? 0, (am ?? 1) - 1, ad ?? 1)
  const tb = Date.UTC(by ?? 0, (bm ?? 1) - 1, bd ?? 1)
  return Math.round((tb - ta) / 86_400_000)
}
export function nowIso(): string {
  return new Date().toISOString()
}
