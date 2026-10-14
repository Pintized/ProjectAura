import { SUMMARY_RANGES, type SummaryRange } from '@/api/schemas'

/** Accessible name of each range option. */
export const RANGE_LABEL: Record<SummaryRange, string> = {
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
  '12m': 'Last 12 months',
}

/** Visible label on narrow screens. It is the tail of RANGE_LABEL, so the label-in-name rule holds (WCAG 2.5.3). */
export const RANGE_SHORT: Record<SummaryRange, string> = {
  '7d': '7 days',
  '30d': '30 days',
  '90d': '90 days',
  '12m': '12 months',
}

/** Used in running text: "$1,240 spent in the last 30 days". */
export const RANGE_PHRASE: Record<SummaryRange, string> = {
  '7d': 'in the last 7 days',
  '30d': 'in the last 30 days',
  '90d': 'in the last 90 days',
  '12m': 'in the last 12 months',
}

export function isSummaryRange(value: string): value is SummaryRange {
  return (SUMMARY_RANGES as readonly string[]).includes(value)
}
