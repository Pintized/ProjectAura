import { describe, expect, it } from 'vitest'
import { dollarsToCents, formatMoney, formatMonth, formatPercent, formatPercentUsed, formatQuantity, formatRelative, parseDateOnly, percentUsed } from './format'

describe('formatMoney', () => {
  it('formats cents as USD', () => {
    expect(formatMoney(123456)).toBe('$1,234.56')
    expect(formatMoney(0)).toBe('$0.00')
  })
  it('uses a true minus sign for negatives and optional plus for positives', () => {
    expect(formatMoney(-5000)).toBe('−$50.00')
    expect(formatMoney(5000, { signed: true })).toBe('+$50.00')
  })
  it('supports whole and compact notation', () => {
    expect(formatMoney(123456, { whole: true })).toBe('$1,235')
    expect(formatMoney(1_290_000, { compact: true })).toBe('$12.9K')
  })
})

describe('dates', () => {
  it('parses YYYY-MM-DD as a local date (no UTC day shift)', () => {
    const d = parseDateOnly('2026-10-01')
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 9, 1])
  })
  it('formats months', () => {
    expect(formatMonth('2026-10')).toBe('Oct 2026')
    expect(formatMonth('2026-10', true)).toBe('Oct')
  })
  it('formats relative times', () => {
    const now = new Date('2026-10-07T12:00:00Z')
    expect(formatRelative(new Date('2026-10-07T11:59:50Z'), now)).toBe('just now')
    expect(formatRelative(new Date('2026-10-07T11:55:00Z'), now)).toBe('5 minutes ago')
    expect(formatRelative(new Date('2026-10-05T12:00:00Z'), now)).toBe('2 days ago')
  })
})

describe('dollarsToCents / formatPercent', () => {
  it('parses user-entered dollar amounts', () => {
    expect(dollarsToCents('200')).toBe(20000)
    expect(dollarsToCents('$1,250.50')).toBe(125050)
    expect(dollarsToCents('abc')).toBeNull()
  })
  it('formats ratios', () => {
    expect(formatPercent(0.953)).toBe('95%')
    expect(formatPercent(0.953, 1)).toBe('95.3%')
  })
})

describe('formatPercentUsed / formatQuantity', () => {
  it('rounds budget usage down so the label never reaches 95% before the warning does', () => {
    expect(formatPercentUsed(0.9459)).toBe('94%')
    expect(formatPercentUsed(0.9659)).toBe('96%')
    expect(formatPercentUsed(0.999)).toBe('99%')
    expect(formatPercentUsed(1.08)).toBe('108%')
  })
  it('keeps exact percents exact despite floating-point products (0.29 * 100 = 28.999…)', () => {
    expect(formatPercentUsed(2900 / 10000)).toBe('29%')
    expect(formatPercentUsed(3480 / 12000)).toBe('29%')
    expect(formatPercentUsed(5700 / 10000)).toBe('57%')
    expect(formatPercentUsed(5800 / 10000)).toBe('58%')
    expect(formatPercentUsed(11300 / 10000)).toBe('113%')
    expect(formatPercentUsed(11600 / 10000)).toBe('116%')
    expect(formatPercentUsed(20100 / 10000)).toBe('201%')
  })
  it('still rounds down just below a whole percent, and never reads 100% while under the limit', () => {
    expect(formatPercentUsed(2899 / 10000)).toBe('28%')
    expect(formatPercentUsed(99_996 / 100_000)).toBe('99%')
    expect(formatPercentUsed(999_999 / 1_000_000)).toBe('99%')
    expect(formatPercentUsed(1)).toBe('100%')
    expect(formatPercentUsed(0)).toBe('0%')
  })
  it('matches exact integer-cents math for every whole percent up to 300% (spent = k% of the limit, and one cent under)', () => {
    const mismatches: string[] = []
    for (const limitCents of [100, 7300, 10_000, 12_000, 25_000, 123_400]) {
      for (let k = 1; k <= 300; k++) {
        const spentCents = (k * limitCents) / 100
        if (!Number.isInteger(spentCents)) continue
        if (formatPercentUsed(spentCents / limitCents) !== `${k}%`) mismatches.push(`${spentCents}/${limitCents}`)
        if (percentUsed((spentCents - 1) / limitCents) !== k - 1) mismatches.push(`${spentCents - 1}/${limitCents}`)
      }
    }
    expect(mismatches).toEqual([])
  })
  it('formats fund quantities with up to 3 decimals', () => {
    expect(formatQuantity(42.3156)).toBe('42.316')
    expect(formatQuantity(1250)).toBe('1,250')
  })
})
