import { cn } from '@/lib/cn'
import { type MoneyFormatOptions, formatMoney } from '@/lib/format'

/** Renders cents as currency. `tone="signed"` colors in/out flows (with a +/− sign, so color isn't the only cue). */
export function Money({ cents, className, tone = 'plain', ...opts }: { cents: number; className?: string; tone?: 'plain' | 'signed' } & MoneyFormatOptions) {
  const signed = tone === 'signed'
  return (
    <span className={cn(signed && cents > 0 && 'text-good', className)}>
      {formatMoney(cents, { ...opts, signed: signed || opts.signed })}
    </span>
  )
}
