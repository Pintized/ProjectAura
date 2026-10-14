import { CalendarDays, Database } from 'lucide-react'
import { type ReactNode, type Ref, useId } from 'react'
import type { FinancialPlan } from '@/api/schemas'
import { AiBadge, AiDisclaimer } from '@/components/AiDisclaimer'
import { Badge } from '@/components/ui/Badge'
import { formatDate, formatDateTime } from '@/lib/format'
import { AREA_META, HEALTH_META, RISK_LABEL, TREND_META } from './planMeta'
import { InvestmentCard, SavingsGoalCard, SpendingAdjustmentCard } from './PlanSections'

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <h2 id={id} className="text-lg font-semibold text-ink">
        {title}
      </h2>
      {children}
    </section>
  )
}

function PlanMeta({ plan }: { plan: FinancialPlan }) {
  const health = HEALTH_META[plan.healthLabel]
  return (
    <div className="flex flex-col gap-3 border-b border-line pb-6">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-ink-2">Overall:</span>
        <Badge tone={health.tone} icon={<health.Icon aria-hidden className="size-3.5" />}>
          {health.label}
        </Badge>
        <AiBadge />
      </div>
      <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-2">
        <span className="inline-flex items-center gap-1.5">
          <CalendarDays aria-hidden className="size-4 shrink-0 text-ink-3" />
          <span>
            Generated <time dateTime={plan.generatedAt}>{formatDateTime(plan.generatedAt)}</time>
          </span>
        </span>
        {/* The plan reasons only from synced account data (Scope §7), so say how fresh that data was. */}
        <span className="inline-flex items-center gap-1.5">
          <Database aria-hidden className="size-4 shrink-0 text-ink-3" />
          <span>
            Based on data as of <time dateTime={plan.dataAsOf}>{formatDateTime(plan.dataAsOf)}</time>
          </span>
        </span>
      </p>
    </div>
  )
}

function Patterns({ patterns }: { patterns: FinancialPlan['patterns'] }) {
  if (!patterns.length) return <p className="text-base text-ink-2">Nothing unusual stood out in your recent activity.</p>
  return (
    <ul className="flex flex-col gap-4">
      {patterns.map((pattern) => {
        const { label, Icon } = TREND_META[pattern.trend]
        return (
          <li key={pattern.id} className="flex items-start gap-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-2 text-ink-2">
              <Icon aria-hidden className="size-4" />
              <span className="sr-only">{label}:</span>
            </span>
            <p className="pt-1 text-base leading-relaxed text-ink">{pattern.text}</p>
          </li>
        )
      })}
    </ul>
  )
}

function Steps({ steps }: { steps: FinancialPlan['steps'] }) {
  if (!steps.length) return <p className="text-base text-ink-2">No action steps right now. Keep doing what you&rsquo;re doing.</p>
  const ordered = [...steps].sort((a, b) => a.priority - b.priority)
  return (
    <ol className="flex flex-col gap-3">
      {ordered.map((step, index) => {
        const area = AREA_META[step.area]
        return (
          <li key={step.id} className="flex gap-4 rounded-xl border border-line bg-surface p-4 sm:p-5 print:break-inside-avoid">
            <span aria-hidden className="tabular flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent">
              {index + 1}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <p className="text-base font-semibold text-ink">{step.title}</p>
                <Badge icon={<area.Icon aria-hidden className="size-3.5" />}>
                  <span className="sr-only">Area: </span>
                  {area.label}
                </Badge>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-2">{step.detail}</p>
            </div>
          </li>
        )
      })}
    </ol>
  )
}

/**
 * The plan as a readable, print-friendly document (G-02, F-03, SC-03; Scope FR10–FR14).
 * `busy` marks it as being replaced while a regeneration is in flight.
 */
export function PlanView({ plan, busy = false, ref }: { plan: FinancialPlan; busy?: boolean; ref?: Ref<HTMLElement> }) {
  return (
    <article
      ref={ref}
      tabIndex={-1}
      aria-label={`Financial plan from ${formatDate(plan.generatedAt)}`}
      aria-busy={busy || undefined}
      className="flex max-w-3xl flex-col gap-10 outline-none"
    >
      <PlanMeta plan={plan} />

      <Section title="Summary">
        <p className="text-base leading-relaxed text-ink">{plan.summary}</p>
      </Section>

      <Section title="What we noticed">
        <Patterns patterns={plan.patterns} />
      </Section>

      <Section title="Your next steps">
        <Steps steps={plan.steps} />
      </Section>

      <div className="flex flex-col gap-5">
        <SavingsGoalCard goal={plan.savingsGoal} />
        <SpendingAdjustmentCard adjustment={plan.spendingAdjustment} />
        <InvestmentCard
          comment={plan.investmentComment}
          riskLabel={plan.investmentComment.riskTolerance ? RISK_LABEL[plan.investmentComment.riskTolerance] : null}
        />
      </div>

      {/* Scope FR14 / §7: the disclaimer is prominent, not fine print. */}
      <div className="rounded-xl border border-line-strong bg-surface-2 p-4 sm:p-5 print:break-inside-avoid">
        <AiDisclaimer text={plan.disclaimer} className="text-sm text-ink-2" />
      </div>

      {/* Scope NFR15: be transparent about which model and prompt produced this plan. */}
      <footer className="flex flex-col gap-2 border-t border-line pt-4">
        <p className="text-xs text-ink-3">
          Model: {plan.model} · Prompt {plan.promptVersion}
        </p>
        <p className="no-print text-sm text-ink-2">
          Tip: to save a copy, choose Download PDF, then pick &ldquo;Save as PDF&rdquo; in the print window.
        </p>
      </footer>
    </article>
  )
}
