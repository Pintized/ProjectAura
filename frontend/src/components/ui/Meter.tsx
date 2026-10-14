import { cn } from '@/lib/cn'
import { formatPercentUsed, percentUsed } from '@/lib/format'

const FILL = {
  ok: 'bg-meter-fill',
  // Both are ≥3:1 against the track in light and dark (WCAG 1.4.11): the bright status-warning
  // amber nearly vanished on the light track (1.4:1), and status-critical isn't re-themed for dark.
  warning: 'bg-meter-warning',
  exceeded: 'bg-bad',
} as const

/**
 * Ratio-against-a-limit meter (dataviz "meter"). The track is a lighter step of the fill's
 * ramp, and the fill switches to a status color as it nears or passes the limit. The visible
 * text label carries the meaning, so color is never the only signal.
 *
 * aria-valuenow stays within 0–100 like the drawn bar (ARIA requires min ≤ now ≤ max), while
 * aria-valuetext carries the real figure ("130%"). Pass `valueText` with the same words as the
 * visible label so screen readers hear what sighted users read; by default it's the percent
 * rounded down, matching formatPercentUsed.
 */
export function Meter({
  ratio,
  level = 'ok',
  label,
  valueText,
  className,
}: {
  ratio: number
  level?: 'ok' | 'warning' | 'exceeded'
  label: string
  /** Spoken value, e.g. "94% used". Defaults to the floored percent ("94%"). */
  valueText?: string
  className?: string
}) {
  const pct = Math.min(1, Math.max(0, ratio)) * 100
  const now = Math.min(100, Math.max(0, percentUsed(ratio)))
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Number.isFinite(now) ? now : 0}
      aria-valuetext={valueText ?? formatPercentUsed(ratio)}
      className={cn('h-2 w-full overflow-hidden rounded-full bg-meter-track', className)}
    >
      <div className={cn('h-full rounded-full transition-[width]', FILL[level])} style={{ width: `${pct}%` }} />
    </div>
  )
}
