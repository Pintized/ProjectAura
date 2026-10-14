import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-xl border border-line bg-surface', className)} {...props} />
}

export interface CardHeaderProps {
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  /** Heading level for the title. Pick the one that fits the page outline. */
  as?: 'h2' | 'h3'
  /** id on the heading, so a wrapping <section aria-labelledby> can use the visible title. */
  titleId?: string
  className?: string
}

export function CardHeader({ title, description, action, as: Heading = 'h2', titleId, className }: CardHeaderProps) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3 px-5 pt-5', className)}>
      {/* Title grows and wraps internally, so short actions stay top-right instead of dropping a line. */}
      <div className="min-w-0 flex-[1_1_14rem]">
        <Heading id={titleId} className="text-base font-semibold text-ink">{title}</Heading>
        {description ? <p className="mt-0.5 text-sm text-ink-2">{description}</p> : null}
      </div>
      {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
    </div>
  )
}

export function CardBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-5', className)} {...props} />
}
