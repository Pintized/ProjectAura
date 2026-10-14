import { cn } from '@/lib/cn'
import type { CategoryId } from '@/api/schemas'
import { CATEGORY_META } from './categoryMeta'

export function CategoryLabel({ category, className }: { category: CategoryId; className?: string }) {
  const { label, Icon } = CATEGORY_META[category]
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <Icon aria-hidden className="size-4 shrink-0 text-ink-3" />
      <span>{label}</span>
    </span>
  )
}
