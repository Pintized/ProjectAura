import { cn } from '@/lib/cn'

/**
 * "••4821" on screen, "ending in 4821" for screen readers. Only the mask is ever sent by the
 * API, never a full account number (Scope NFR3).
 */
export function AccountMask({ mask, className }: { mask: string; className?: string }) {
  return (
    <span className={cn('tabular', className)}>
      <span aria-hidden>••{mask}</span>
      <span className="sr-only">ending in {mask}</span>
    </span>
  )
}
