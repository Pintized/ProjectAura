import { ArrowRight, CircleCheck, LoaderCircle, MessageCircle, PiggyBank, Sparkles, TrendingUp, TriangleAlert, WalletCards } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { errorMessage } from '@/api/http'
import { usePlan } from '@/api/insights'
import type { FinancialPlan } from '@/api/schemas'
import { useAssistant } from '@/app/layout/assistantContext'
import { AiBadge, AiDisclaimer } from '@/components/AiDisclaimer'
import { Term } from '@/components/Term'
import { Alert } from '@/components/ui/Alert'
import { Badge, type Tone } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { buttonClasses } from '@/components/ui/buttonClasses'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { ErrorState, Skeleton } from '@/components/ui/Feedback'
import { type PlanGeneration, usePlanGeneration } from '@/hooks/usePlanGeneration'
import { cn } from '@/lib/cn'
import { formatDateTime } from '@/lib/format'

/** NFR-PERF-001: plan generation can take up to 15 s at p95, so say so up front. */
const PENDING_MESSAGE = 'Analyzing your accounts… this can take up to 15 seconds'

const HEALTH: Record<FinancialPlan['healthLabel'], { label: string; tone: Tone; Icon: typeof CircleCheck }> = {
  needs_attention: { label: 'Needs attention', tone: 'warn', Icon: TriangleAlert },
  on_track: { label: 'On track', tone: 'good', Icon: CircleCheck },
  strong: { label: 'Strong', tone: 'good', Icon: TrendingUp },
}

function PlanView({ plan, run }: { plan: FinancialPlan; run: PlanGeneration }) {
  const { openAssistant } = useAssistant()
  const steps = [...plan.steps].sort((a, b) => a.priority - b.priority).slice(0, 3)
  const health = HEALTH[plan.healthLabel]
  return (
    <>
      <CardHeader title="Your plan at a glance" description={`Based on your accounts as of ${formatDateTime(plan.dataAsOf)}`} action={<AiBadge />} />
      <CardBody className="flex flex-1 flex-col gap-5">
        {/* A regeneration (usually started on the plan page) failed; the saved plan below is unchanged. */}
        {run.status === 'error' ? (
          <Alert
            tone="bad"
            title="We couldn’t update your plan"
            action={
              <Button variant="secondary" size="sm" onClick={run.start}>
                Try again
              </Button>
            }
          >
            {errorMessage(run.error)} Your current plan is still shown.
          </Alert>
        ) : null}

        <div className="flex flex-col items-start gap-2">
          <Badge tone={health.tone} icon={<health.Icon aria-hidden className="size-3.5" />}>
            Overall: {health.label}
          </Badge>
          <p className="text-base leading-relaxed text-ink">{plan.summary}</p>
        </div>

        {steps.length ? (
          <div>
            <h3 className="text-sm font-semibold text-ink">Your next {steps.length === 1 ? 'step' : `${steps.length} steps`}</h3>
            <ol className="mt-3 flex flex-col gap-4">
              {steps.map((step, i) => (
                <li key={step.id} className="flex gap-3">
                  <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-accent">
                    {i + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink">{step.title}</p>
                    <p className="mt-0.5 text-sm text-ink-2">{step.detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ) : null}

        <div className="mt-auto flex flex-col gap-4 border-t border-line pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/insights" className={buttonClasses('secondary', 'sm')}>
              See your full plan
              <ArrowRight aria-hidden className="size-4" />
            </Link>
            <Button variant="ghost" size="sm" icon={<MessageCircle aria-hidden className="size-4" />} onClick={() => openAssistant('What should I focus on first in my plan?')}>
              Ask about my plan
            </Button>
          </div>
          <AiDisclaimer text={plan.disclaimer} />
        </div>
      </CardBody>
    </>
  )
}

function Includes({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      <span className="mt-0.5 shrink-0 text-accent [&_svg]:size-4">{icon}</span>
      <span>{children}</span>
    </li>
  )
}

function NoPlanView({ run }: { run: PlanGeneration }) {
  return (
    <>
      <CardHeader title="Your financial plan" description="A short, personal plan written in plain language" />
      <CardBody className="flex flex-1 flex-col gap-4">
        <p className="text-sm text-ink-2">Our AI reads your balances and recent spending, then suggests:</p>
        <ul className="flex flex-col gap-2.5 text-sm text-ink">
          <Includes icon={<PiggyBank aria-hidden />}>A savings goal, with how much to set aside each month</Includes>
          <Includes icon={<WalletCards aria-hidden />}>One spending change that would help the most</Includes>
          <Includes icon={<TrendingUp aria-hidden />}>
            A note on your investments that fits your <Term term="risk tolerance" />
          </Includes>
        </ul>

        {run.status === 'error' ? (
          <Alert
            tone="bad"
            title="We couldn’t create your plan"
            action={
              <Button variant="secondary" size="sm" onClick={run.start}>
                Try again
              </Button>
            }
          >
            {errorMessage(run.error)}
          </Alert>
        ) : null}

        <div className="mt-auto flex flex-col gap-2 pt-2">
          <Button className="self-start" icon={<Sparkles aria-hidden className="size-4" />} loading={run.status === 'pending'} onClick={run.start}>
            Generate my plan
          </Button>
          <p className="text-sm text-ink-3">This only reads your data. It never moves money.</p>
        </div>
      </CardBody>
    </>
  )
}

function PlanSkeleton() {
  return (
    <>
      <CardHeader title="Your financial plan" />
      <CardBody>
        <div role="status">
          <span className="sr-only">Loading your plan…</span>
          <div aria-hidden className="flex flex-col gap-3">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-4" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        </div>
      </CardBody>
    </>
  )
}

/**
 * UC-DASH-01 step 6: the AI summary lives ON the dashboard. Shows the saved plan's summary and
 * top three steps, or offers to generate one (G-02). Every AI output carries its badge and
 * disclaimer (FR14). The run is shared with the plan page (usePlanGeneration), so a run started
 * there, or here before the user left, still shows its progress and can't be started twice
 * (NFR-PERF-001).
 */
export function PlanSummaryCard({ className }: { className?: string }) {
  const plan = usePlan()
  const run = usePlanGeneration()

  let body: ReactNode
  if (plan.data) body = <PlanView plan={plan.data} run={run} />
  else if (plan.data === null) body = <NoPlanView run={run} />
  else if (plan.isError)
    body = (
      <>
        <CardHeader title="Your financial plan" />
        <ErrorState title="We couldn’t load your plan" message={errorMessage(plan.error)} onRetry={() => void plan.refetch()} />
      </>
    )
  else body = <PlanSkeleton />

  return (
    <Card className={cn('flex flex-col', className)}>
      {body}
      {/* Always mounted, so screen readers reliably announce progress and completion. */}
      <div role="status">
        {run.status === 'pending' ? (
          <p className="mx-5 mb-5 flex items-center gap-2 text-sm text-ink-2">
            <LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin" />
            {PENDING_MESSAGE}
            {plan.data ? '. Your current plan stays here until the new one is ready.' : null}
          </p>
        ) : run.status === 'success' ? (
          <p className="sr-only">Your plan is ready.</p>
        ) : null}
      </div>
    </Card>
  )
}
