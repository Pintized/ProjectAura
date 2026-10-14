import { Sparkles } from 'lucide-react'
import { AI_DISCLAIMER } from '@/lib/constants'
import { cn } from '@/lib/cn'

/** Scope FR14 / §7: every AI-generated output is labeled and carries this disclaimer. */
export function AiDisclaimer({ text = AI_DISCLAIMER, className }: { text?: string; className?: string }) {
  return (
    <p className={cn('flex items-start gap-1.5 text-xs text-ink-3', className)}>
      <Sparkles aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span>
        <span className="font-medium text-ink-2">AI-generated.</span> {text}
      </span>
    </p>
  )
}

export function AiBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-info-soft px-2 py-0.5 text-xs font-medium text-info">
      <Sparkles aria-hidden className="size-3" /> AI-generated
    </span>
  )
}
