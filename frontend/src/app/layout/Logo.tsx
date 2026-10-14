import { APP_NAME } from '@/lib/constants'
import { cn } from '@/lib/cn'

/** `compact`: below 400px show only the mark (the app name is in the page title and the drawer). */
export function Logo({ inverted = false, compact = false, className }: { inverted?: boolean; compact?: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2 font-semibold', className)}>
      <svg aria-hidden viewBox="0 0 32 32" className="size-7">
        <rect width="32" height="32" rx="8" className={inverted ? 'fill-on-accent' : 'fill-accent'} />
        <path d="M8 21.5 13 15l4 3.5 7-9" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={inverted ? 'stroke-accent' : 'stroke-on-accent'} />
      </svg>
      <span className={cn('whitespace-nowrap', inverted ? 'text-on-accent' : 'text-ink', compact && 'sr-only min-[400px]:not-sr-only')}>{APP_NAME}</span>
    </span>
  )
}
