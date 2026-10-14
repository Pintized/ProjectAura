import { LoaderCircle } from 'lucide-react'
import { type Ref, useEffect, useState } from 'react'
import { cn } from '@/lib/cn'

/** NFR-PERF-001: plan generation completes within 15 s at p95. */
const EXPECTED_MAX_SECONDS = 15

/**
 * Whole seconds since `startedAt` (default: mount). Measured from the clock, so throttled background
 * tabs stay accurate, and a run picked up again after navigating back keeps its true elapsed time.
 */
function useElapsedSeconds(startedAt: number | undefined): number {
  const [start] = useState(() => startedAt ?? Date.now())
  const [seconds, setSeconds] = useState(() => Math.max(0, Math.floor((Date.now() - start) / 1000)))
  useEffect(() => {
    const id = window.setInterval(() => setSeconds(Math.max(0, Math.floor((Date.now() - start) / 1000))), 1000)
    return () => window.clearInterval(id)
  }, [start])
  return seconds
}

/**
 * Shown while the AI builds the plan. It is not a live region itself: the page announces the start and
 * end of a run once, from a region that is always present, because live regions inserted already
 * filled are often not read. It can take focus (tabIndex -1) when the button that started the run goes
 * away. The ticking counter is a `timer` (aria-live off) so screen readers aren't interrupted every second.
 */
export function GeneratingPanel({
  keepingPrevious = false,
  startedAt,
  className,
  ref,
}: {
  keepingPrevious?: boolean
  startedAt?: number
  className?: string
  ref?: Ref<HTMLDivElement>
}) {
  const seconds = useElapsedSeconds(startedAt)
  return (
    <div ref={ref} tabIndex={-1} className={cn('flex items-start gap-4 rounded-xl border border-line bg-surface p-5', className)}>
      <LoaderCircle aria-hidden className="mt-0.5 size-5 shrink-0 animate-spin text-accent" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-ink">Analyzing your accounts…</p>
        <p className="mt-1 text-sm text-ink-2">This usually takes a few seconds (up to {EXPECTED_MAX_SECONDS}).</p>
        <p role="timer" aria-live="off" className="tabular mt-3 text-sm text-ink-3">
          {seconds} {seconds === 1 ? 'second' : 'seconds'} elapsed
        </p>
        {seconds > EXPECTED_MAX_SECONDS ? (
          <p className="mt-2 text-sm text-ink-2">This is taking longer than usual. Hang tight: your plan will appear here when it&rsquo;s ready.</p>
        ) : null}
        {keepingPrevious ? <p className="mt-2 text-sm text-ink-2">Your current plan stays below until the new one is ready.</p> : null}
      </div>
    </div>
  )
}
