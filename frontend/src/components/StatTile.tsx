import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

/** Stat tile (dataviz contract): label · value · optional delta/footnote. Proportional figures for the value. */
export function StatTile({ label, value, footnote, className, hero = false }: { label: ReactNode; value: ReactNode; footnote?: ReactNode; className?: string; hero?: boolean }) {
  return (
    <div className={cn('rounded-xl border border-line bg-surface p-5', className)}>
      <p className="text-sm text-ink-2">{label}</p>
      <p className={cn('mt-1 font-semibold tracking-tight text-ink', hero ? 'text-4xl sm:text-5xl' : 'text-2xl')}>{value}</p>
      {footnote ? <div className="mt-2 text-sm text-ink-3">{footnote}</div> : null}
    </div>
  )
}
