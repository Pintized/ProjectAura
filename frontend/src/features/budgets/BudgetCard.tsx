import { CircleAlert, CircleCheck, Info, Lightbulb, MessageCircle, Pencil, Trash2, TriangleAlert } from 'lucide-react'
import { useId } from 'react'
import type { BudgetStatus } from '@/api/schemas'
import { useAssistant } from '@/app/layout/assistantContext'
import { AiBadge, AiDisclaimer } from '@/components/AiDisclaimer'
import { CategoryLabel } from '@/components/category'
import { categoryLabel } from '@/components/categoryMeta'
import { Badge, type Tone } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Skeleton } from '@/components/ui/Feedback'
import { Meter } from '@/components/ui/Meter'
import { cn } from '@/lib/cn'
import { formatMoney, formatPercentUsed } from '@/lib/format'
import { daysLeftInMonth, daysLeftLabel } from './budgetForm'

/**
 * Whether warning/exceeded cards show the AI tip panel, from usePreferences().budgetAlertsEnabled.
 * 'pending' while preferences load, so a user who turned alerts off never sees a tip flash in.
 */
export type BudgetTipMode = 'show' | 'hide' | 'pending'

const STATUS: Record<BudgetStatus['level'], { tone: Tone; label: string; Icon: typeof CircleCheck }> = {
  ok: { tone: 'good', label: 'On track', Icon: CircleCheck },
  warning: { tone: 'warn', label: 'Close to limit', Icon: TriangleAlert },
  exceeded: { tone: 'bad', label: 'Over budget', Icon: CircleAlert },
}

/** Status is always icon + text, never color alone (NFR-ACC-001). */
export function BudgetStatusBadge({ level }: { level: BudgetStatus['level'] }) {
  const { tone, label, Icon } = STATUS[level]
  return (
    <Badge tone={tone} icon={<Icon aria-hidden className="size-3.5" />} className="text-sm">
      {label}
    </Badge>
  )
}

/** UC-BUD-01 step 4: the AI's tactical tip for a budget at or past the 95% threshold (FR14 labeling). */
function BudgetTip({ budget }: { budget: BudgetStatus }) {
  const { openAssistant } = useAssistant()
  const label = categoryLabel(budget.category)
  const { recommendation } = budget

  if (!recommendation) {
    // AI is unavailable: the numbers above still stand on their own.
    return (
      <p className="flex items-start gap-2 rounded-lg bg-surface-2 px-4 py-3 text-sm text-ink-2">
        <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>AI tip unavailable right now.</span>
      </p>
    )
  }

  const exceeded = budget.level === 'exceeded'
  return (
    <div className={cn('flex flex-col gap-3 rounded-lg px-4 py-4', exceeded ? 'bg-bad-soft' : 'bg-warn-soft')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={cn('flex items-center gap-2 text-sm font-semibold', exceeded ? 'text-bad' : 'text-warn')}>
          <Lightbulb aria-hidden className="size-4 shrink-0" />
          {exceeded ? 'How to keep this from growing' : 'How to stay under your limit'}
        </p>
        <AiBadge />
      </div>
      <p className="text-sm leading-relaxed text-ink">{recommendation.text}</p>
      <AiDisclaimer text={recommendation.disclaimer} />
      <div>
        <Button
          variant="ghost"
          size="sm"
          className="-ml-3"
          icon={<MessageCircle aria-hidden className="size-4" />}
          onClick={() => openAssistant(`How can I stay within my ${label.toLowerCase()} budget for the rest of this month?`)}
        >
          Ask AI a follow-up <span className="sr-only">about {label}</span>
        </Button>
      </div>
    </div>
  )
}

/** One category budget: progress against the limit, status, days left, and the AI tip when it matters. */
export function BudgetCard({
  budget,
  tips,
  onEdit,
  onDelete,
}: {
  budget: BudgetStatus
  /** When 'hide' (alerts off), the status badge stays and only the tip panel is hidden. */
  tips: BudgetTipMode
  onEdit: () => void
  onDelete: () => void
}) {
  const headingId = useId()
  const label = categoryLabel(budget.category)
  const remaining = budget.limitCents - budget.spentCents
  const days = daysLeftInMonth(budget.month)
  const usedLabel = `${formatPercentUsed(budget.ratio)} used`

  return (
    <Card className="h-full">
      <article aria-labelledby={headingId} className="flex h-full flex-col gap-5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h3 id={headingId} className="text-base font-semibold text-ink">
            <CategoryLabel category={budget.category} />
          </h3>
          <BudgetStatusBadge level={budget.level} />
        </div>

        <div className="flex flex-col gap-2">
          <div className="tabular flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
            <p className="text-ink-2">
              <strong className="font-semibold text-ink">{formatMoney(budget.spentCents)}</strong> of {formatMoney(budget.limitCents)} spent
            </p>
            <p className={remaining < 0 ? 'font-semibold text-bad' : 'font-medium text-ink'}>
              {remaining < 0 ? `${formatMoney(-remaining)} over` : `${formatMoney(remaining)} left`}
            </p>
          </div>
          {/* Screen readers hear the same floored figure as the visible label below (NFR-ACC-001). */}
          <Meter ratio={budget.ratio} level={budget.level} label={`${label} budget used`} valueText={usedLabel} />
          <p className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm text-ink-3">
            <span>{usedLabel}</span>
            <span>{daysLeftLabel(days)}</span>
          </p>
        </div>

        {budget.level !== 'ok' && tips === 'show' ? <BudgetTip budget={budget} /> : null}
        {budget.level !== 'ok' && tips === 'pending' ? <Skeleton className="h-24 rounded-lg" /> : null}

        <div className="mt-auto flex flex-wrap gap-2 border-t border-line pt-4">
          <Button variant="ghost" size="sm" icon={<Pencil aria-hidden className="size-4" />} onClick={onEdit}>
            Edit limit <span className="sr-only">for {label}</span>
          </Button>
          <Button variant="ghost" size="sm" icon={<Trash2 aria-hidden className="size-4" />} onClick={onDelete}>
            Delete <span className="sr-only">{label} budget</span>
          </Button>
        </div>
      </article>
    </Card>
  )
}
