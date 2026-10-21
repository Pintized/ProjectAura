import { ArrowRight, ChartPie, CircleCheck, PiggyBank, ShieldCheck, Wallet } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useMe } from '@/api/auth'
import { usePreferences } from '@/api/profile'
import type { FinancialPlan, RiskTolerance } from '@/api/schemas'
import { CategoryLabel } from '@/components/category'
import { Money } from '@/components/Money'
import { Term } from '@/components/Term'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { Meter } from '@/components/ui/Meter'
import { formatDate, formatMoney, formatPercent } from '@/lib/format'
import { RISK_LABEL } from './planMeta'

/** SC-03 / Scope FR11: the three parts every plan includes. Each is a card section of the plan document. */

function SectionIcon({ children }: { children: ReactNode }) {
  return <span className="flex size-9 items-center justify-center rounded-full bg-accent-soft text-accent [&_svg]:size-4.5">{children}</span>
}

/** A labelled figure: small label above, value below. */
function Figure({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className="mt-1 text-lg font-semibold text-ink">{children}</dd>
    </div>
  )
}

function PerMonth() {
  return <span className="text-sm font-normal text-ink-2"> a month</span>
}

export function SavingsGoalCard({ goal }: { goal: FinancialPlan['savingsGoal'] }) {
  const reached = goal.currentCents >= goal.targetCents
  // Round progress down until the goal is truly met, so 99.6% never reads as "100%" beside a
  // monthly contribution that is still needed. Whole percents, computed from integer cents.
  const ratio = reached ? 1 : Math.max(0, Math.floor((goal.currentCents * 100) / goal.targetCents)) / 100
  return (
    <Card className="print:break-inside-avoid">
      <CardHeader as="h2" title="Savings goal" description={goal.title} action={<SectionIcon><PiggyBank aria-hidden /></SectionIcon>} />
      <CardBody className="flex flex-col gap-5">
        <p className="text-sm leading-relaxed text-ink-2">
          This goal builds your <Term term="emergency fund" />: a cushion for surprises such as a car repair or a gap between jobs.
        </p>

        <div>
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
            <span className="text-ink">
              <Money cents={goal.currentCents} whole className="font-semibold" /> saved so far
            </span>
            <span className="text-ink-2">
              {formatPercent(ratio)} of <Money cents={goal.targetCents} whole /> goal
            </span>
          </div>
          <Meter
            ratio={ratio}
            label={`Savings goal progress: ${formatMoney(goal.currentCents, { whole: true })} of ${formatMoney(goal.targetCents, { whole: true })} saved`}
          />
          {reached ? (
            <p className="mt-2 flex items-center gap-1.5 text-sm font-medium text-good">
              <CircleCheck aria-hidden className="size-4" />
              You&rsquo;ve already reached this goal.
            </p>
          ) : null}
        </div>

        <dl className="grid gap-4 sm:grid-cols-2">
          <Figure label="Monthly contribution">
            {goal.monthlyContributionCents > 0 ? (
              <>
                <Money cents={goal.monthlyContributionCents} whole />
                <PerMonth />
              </>
            ) : (
              'None needed right now'
            )}
          </Figure>
          <Figure label="Target date">
            <time dateTime={goal.targetDate}>{formatDate(goal.targetDate)}</time>
          </Figure>
        </dl>

        <p className="text-sm leading-relaxed text-ink-2">
          <span className="font-medium text-ink">Why this goal: </span>
          {goal.rationale}
        </p>

        {/* Charter 1.4 / BR-002: the app is read-only, so the user acts at their own bank. */}
        <p className="flex items-start gap-2 rounded-lg bg-surface-2 p-3 text-sm text-ink-2">
          <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
          <span>
            Aura Economics is read-only and never moves money. To start saving, set up an automatic transfer at your bank.
          </span>
        </p>
      </CardBody>
    </Card>
  )
}

export function SpendingAdjustmentCard({ adjustment }: { adjustment: FinancialPlan['spendingAdjustment'] }) {
  const freed = adjustment.currentMonthlyCents - adjustment.suggestedMonthlyCents
  return (
    <Card className="print:break-inside-avoid">
      <CardHeader
        as="h2"
        title="Spending adjustment"
        description={<CategoryLabel category={adjustment.category} />}
        action={<SectionIcon><Wallet aria-hidden /></SectionIcon>}
      />
      <CardBody className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          <div>
            <p className="text-sm text-ink-2">You spend now</p>
            <p className="mt-1 text-lg font-semibold text-ink">
              <Money cents={adjustment.currentMonthlyCents} whole />
              <PerMonth />
            </p>
          </div>
          <ArrowRight aria-hidden className="mb-1.5 size-5 shrink-0 text-ink-3" />
          <div>
            <p className="text-sm text-ink-2">Suggested</p>
            <p className="mt-1 text-lg font-semibold text-ink">
              <Money cents={adjustment.suggestedMonthlyCents} whole />
              <PerMonth />
            </p>
          </div>
        </div>

        {freed > 0 ? (
          <p className="inline-flex w-fit items-center gap-2 rounded-lg bg-good-soft px-3 py-2 text-sm font-medium text-good">
            <PiggyBank aria-hidden className="size-4 shrink-0" />
            <span>
              Frees up <Money cents={freed} whole /> a month
            </span>
          </p>
        ) : null}

        <p className="text-sm leading-relaxed text-ink-2">
          <span className="font-medium text-ink">Why this category: </span>
          {adjustment.rationale}
        </p>
      </CardBody>
    </Card>
  )
}

const linkClass = 'font-medium text-accent underline underline-offset-2'

/**
 * Why the plan's investment comment left out risk tolerance, and the one step that would include it.
 * The cause differs: the user turned off profile sharing for the AI, has no risk tolerance on file,
 * or the plan predates turning sharing back on.
 */
function RiskNotIncludedNote() {
  const preferences = usePreferences()
  const me = useMe()
  if (preferences.data?.aiUsesProfile === false) {
    return (
      <p className="text-sm text-ink-2">
        You&rsquo;ve turned off &ldquo;Use my profile in AI answers&rdquo; in{' '}
        <Link to="/settings" className={linkClass}>
          Settings
        </Link>
        , so this comment doesn&rsquo;t use your risk tolerance. To compare your mix with common guidelines, turn it on and
        then regenerate your plan.
      </p>
    )
  }
  if (me.data && me.data.riskTolerance === null) {
    return (
      <p className="text-sm text-ink-2">
        Add your risk tolerance in{' '}
        <Link to="/profile" className={linkClass}>
          your profile
        </Link>{' '}
        to compare your mix with common guidelines.
      </p>
    )
  }
  if (preferences.data && me.data) {
    return (
      <p className="text-sm text-ink-2">
        This plan was made before the AI could use your risk tolerance. Regenerate your plan to compare your mix with common
        guidelines.
      </p>
    )
  }
  if (preferences.isError || me.isError) {
    return (
      <p className="text-sm text-ink-2">
        You can check your risk tolerance in{' '}
        <Link to="/profile" className={linkClass}>
          your profile
        </Link>{' '}
        and whether the AI may use it in{' '}
        <Link to="/settings" className={linkClass}>
          Settings
        </Link>
        .
      </p>
    )
  }
  return null
}

/**
 * The plan used a risk tolerance, but the profile has moved on since: the user picked a different one,
 * or turned off profile sharing for the AI. Scope FR11 bases the comment on the stated risk tolerance,
 * and a saved plan is only replaced by regenerating it, so say what changed and how to update it.
 */
function RiskChangedNote({ planRisk }: { planRisk: RiskTolerance }) {
  const preferences = usePreferences()
  const me = useMe()
  if (preferences.data?.aiUsesProfile === false) {
    return (
      <p className="text-sm text-ink-2">
        You&rsquo;ve since turned off &ldquo;Use my profile in AI answers&rdquo; in{' '}
        <Link to="/settings" className={linkClass}>
          Settings
        </Link>
        , so your next plan won&rsquo;t use your risk tolerance.
      </p>
    )
  }
  const current = me.data?.riskTolerance
  if (current && current !== planRisk) {
    return (
      <p className="text-sm text-ink-2">
        Your profile now says {RISK_LABEL[current]}. Regenerate your plan to update this comment.
      </p>
    )
  }
  return null
}

export function InvestmentCard({ comment, riskLabel }: { comment: FinancialPlan['investmentComment']; riskLabel: string | null }) {
  const note = !riskLabel ? <RiskNotIncludedNote /> : comment.riskTolerance ? <RiskChangedNote planRisk={comment.riskTolerance} /> : null
  return (
    <Card className="print:break-inside-avoid">
      <CardHeader as="h2" title="Investments" action={<SectionIcon><ChartPie aria-hidden /></SectionIcon>} />
      <CardBody className="flex flex-col gap-4">
        <p className="text-sm leading-relaxed text-ink-2">
          How your investment <Term term="allocation" /> compares with the level of ups and downs you&rsquo;re comfortable with.
        </p>
        <p className="text-base leading-relaxed text-ink">{comment.text}</p>
        <dl className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
          {/* The plan's snapshot, which can differ from the profile today (see RiskChangedNote). */}
          <dt className="text-ink-2">
            <Term term="risk tolerance">Risk tolerance</Term> used in this plan:
          </dt>
          <dd className="font-medium text-ink">{riskLabel ?? 'Not included'}</dd>
        </dl>
        {note}
      </CardBody>
    </Card>
  )
}
