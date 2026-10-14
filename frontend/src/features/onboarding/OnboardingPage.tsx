import { zodResolver } from '@hookform/resolvers/zod'
import { ArrowLeft, ArrowRight, Info, LogOut, ShieldCheck } from 'lucide-react'
import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { Navigate, useNavigate } from 'react-router'
import { z } from 'zod'
import { useLogout, useMe } from '@/api/auth'
import { useUpdateProfile } from '@/api/profile'
import { isUnauthorized } from '@/api/session'
import { Logo } from '@/app/layout/Logo'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card, CardBody } from '@/components/ui/Card'
import { PageHeader } from '@/components/ui/PageHeader'
import { cn } from '@/lib/cn'
import { READ_ONLY_NOTICE } from '@/lib/constants'
import { GoalsField, MonthlyIncomeField, RiskToleranceField } from '@/features/profile/ProfileFields'
import {
  GoalsInputSchema,
  MonthlyIncomeInputSchema,
  RiskToleranceInputSchema,
  financialDefaults,
  incomeInputToCents,
  sortServerErrors,
} from '@/features/profile/profileOptions'

const OnboardingSchema = z.object({
  riskTolerance: RiskToleranceInputSchema,
  goals: GoalsInputSchema,
  monthlyIncome: MonthlyIncomeInputSchema,
})
type FormInput = z.input<typeof OnboardingSchema>
type FormValues = z.output<typeof OnboardingSchema>
type StepField = keyof FormInput

interface Step {
  field: StepField
  /** Short name used in the progress indicator. */
  name: string
  question: string
  why: ReactNode
}

const STEPS: readonly [Step, Step, Step] = [
  {
    field: 'riskTolerance',
    name: 'Comfort with risk',
    question: 'How do you feel about ups and downs?',
    why: 'Your answer shapes the investing comments in your AI plan, such as how much it suggests keeping in steadier choices like bonds and cash. We never place trades.',
  },
  {
    field: 'goals',
    name: 'Your goals',
    question: 'What are you working toward?',
    why: 'Your plan puts these first. For example, choosing “Build an emergency fund” makes saving for surprises one of your first steps.',
  },
  {
    field: 'monthlyIncome',
    name: 'Monthly income',
    question: 'How much do you take home each month?',
    why: 'It helps the plan suggest savings amounts that are realistic for you. If you skip it, the plan estimates your income from deposits in the accounts you link.',
  },
]
const LAST_STEP = STEPS.length - 1
const isStepField = (name: string): name is StepField => STEPS.some((s) => s.field === name)

/**
 * The step buttons change meaning under the pointer (Next becomes "Finish setup"), so the second
 * click of a double-click would skip a question or submit early. Only single clicks count.
 * Keyboard activation reports detail 0, so it is unaffected.
 */
const isRepeatClick = (event: MouseEvent) => event.detail > 1

/** Scope FR19: the onboarding questionnaire, a precondition for the dashboard (UC-DASH-01). */
export default function OnboardingPage() {
  const me = useMe()
  const update = useUpdateProfile()
  const logout = useLogout()
  const navigate = useNavigate()
  const [stepIndex, setStepIndex] = useState(0)
  // Focus follows the step only after the user has moved, never on first load.
  const [hasMoved, setHasMoved] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)

  const form = useForm<FormInput, unknown, FormValues>({
    resolver: zodResolver(OnboardingSchema),
    defaultValues: financialDefaults(me.data),
  })
  const { errors } = form.formState
  const step = STEPS[stepIndex] ?? STEPS[0]
  const isLast = stepIndex === LAST_STEP

  const goTo = (index: number) => {
    setHasMoved(true)
    setStepIndex(index)
  }

  // Move focus to the new question so screen-reader users hear which step they're on.
  useEffect(() => {
    if (hasMoved) headingRef.current?.focus()
  }, [stepIndex, hasMoved])

  // Jump back to the earliest step that has an error.
  const showFirstError = (fieldErrors: Partial<Record<StepField, unknown>>) => {
    const first = STEPS.findIndex((s) => fieldErrors[s.field])
    if (first >= 0 && first !== stepIndex) goTo(first)
  }

  // Map server-side field errors (422 validation_error) onto the questions they belong to.
  // Anything that matches no question is shown in the form-level alert instead (serverErrors.formMessage).
  const showServerErrors = (error: unknown) => {
    const { onFields } = sortServerErrors(error, isStepField)
    for (const { field } of STEPS) {
      const message = onFields[field]
      if (message) form.setError(field, { type: 'server', message })
    }
    showFirstError(onFields)
  }

  const next = async () => {
    const valid = await form.trigger(step.field, { shouldFocus: true })
    if (valid) goTo(stepIndex + 1)
  }

  const finish = form.handleSubmit(
    (values) =>
      update.mutate(
        {
          riskTolerance: values.riskTolerance,
          goals: values.goals,
          monthlyIncomeCents: incomeInputToCents(values.monthlyIncome),
          onboardingComplete: true,
        },
        { onSuccess: () => navigate('/accounts?welcome=1', { replace: true }), onError: showServerErrors },
      ),
    showFirstError,
  )

  const skipIncome = () => {
    form.setValue('monthlyIncome', '')
    form.clearErrors('monthlyIncome')
    void finish()
  }

  // Revalidate a field as soon as it's fixed, so a stale error doesn't linger.
  const revalidateIfInvalid = (field: StepField) => {
    if (form.getFieldState(field).error) void form.trigger(field)
  }

  const serverErrors = sortServerErrors(update.error, isStepField)

  // Sign out fails closed (useLogout): leave only once the server ended the session, or says there
  // was none (401). Otherwise stay, still signed in, and say so.
  const toLogin = () => navigate('/login', { replace: true })
  const signOut = () =>
    logout.mutate(undefined, {
      onSuccess: toLogin,
      onError: (error) => {
        if (isUnauthorized(error)) toLogin()
      },
    })
  const signOutFailed = logout.isError && !isUnauthorized(logout.error)

  // Already set up: answers are edited on the Profile page, where nothing is cleared by "Skip".
  // Not while a submit is in flight or done, so this never races the redirect to /accounts?welcome=1.
  if (me.data?.onboardingComplete && update.isIdle) return <Navigate to="/dashboard" replace />

  return (
    <div className="min-h-dvh bg-canvas">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-16 w-full max-w-3xl items-center justify-between gap-4 px-4 sm:px-6">
          <Logo />
          <Button
            variant="ghost"
            size="sm"
            icon={<LogOut aria-hidden className="size-4" />}
            loading={logout.isPending}
            onClick={signOut}
          >
            Sign out
          </Button>
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        {signOutFailed ? (
          <Alert tone="bad" className="mb-6">
            We couldn’t sign you out. Check your connection and try again.
          </Alert>
        ) : null}
        <PageHeader
          title="Let’s personalize your dashboard"
          description="Three quick questions help the AI tailor your plan to you. It takes about a minute, and you can change any answer later on your Profile page."
        />

        <StepProgress index={stepIndex} total={STEPS.length} name={step.name} />

        <form
          noValidate
          onSubmit={(event) => {
            if (isLast) {
              void finish(event)
            } else {
              event.preventDefault()
              void next()
            }
          }}
        >
          <Card>
            <CardBody className="flex flex-col gap-6 sm:p-8">
              <h2 ref={headingRef} tabIndex={-1} className="text-lg font-semibold text-ink outline-none">
                {step.question}
              </h2>

              {step.field === 'riskTolerance' ? (
                <Controller
                  control={form.control}
                  name="riskTolerance"
                  render={({ field, fieldState }) => (
                    <RiskToleranceField
                      required
                      name={field.name}
                      value={field.value}
                      onChange={(value) => {
                        field.onChange(value)
                        revalidateIfInvalid('riskTolerance')
                      }}
                      onBlur={field.onBlur}
                      inputRef={field.ref}
                      error={fieldState.error?.message}
                    />
                  )}
                />
              ) : null}

              {step.field === 'goals' ? (
                <Controller
                  control={form.control}
                  name="goals"
                  render={({ field, fieldState }) => (
                    <GoalsField
                      required
                      name={field.name}
                      value={field.value}
                      onChange={(value) => {
                        field.onChange(value)
                        revalidateIfInvalid('goals')
                      }}
                      onBlur={field.onBlur}
                      inputRef={field.ref}
                      error={fieldState.error?.message}
                    />
                  )}
                />
              ) : null}

              {step.field === 'monthlyIncome' ? <MonthlyIncomeField error={errors.monthlyIncome?.message} {...form.register('monthlyIncome')} /> : null}

              <div className="flex gap-3 rounded-lg bg-surface-2 p-4 text-sm">
                <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-info" />
                <div>
                  <p className="font-medium text-ink">Why we ask</p>
                  <p className="mt-0.5 text-ink-2">{step.why}</p>
                </div>
              </div>

              {serverErrors.formMessage ? (
                <Alert tone="bad" title="We couldn’t save your answers">
                  {serverErrors.formMessage}
                </Alert>
              ) : null}
            </CardBody>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-4 sm:px-8">
              {stepIndex > 0 ? (
                <Button
                  variant="secondary"
                  icon={<ArrowLeft aria-hidden className="size-4" />}
                  onClick={(event) => {
                    if (!isRepeatClick(event)) goTo(stepIndex - 1)
                  }}
                  disabled={update.isPending}
                >
                  Back
                </Button>
              ) : (
                <span />
              )}
              <div className="flex flex-wrap items-center gap-2">
                {isLast ? (
                  <Button variant="ghost" onClick={skipIncome} disabled={update.isPending}>
                    Skip
                  </Button>
                ) : null}
                <Button
                  type="submit"
                  loading={isLast && update.isPending}
                  onClick={(event) => {
                    if (isRepeatClick(event)) event.preventDefault()
                  }}
                >
                  {isLast ? 'Finish setup' : 'Next'}
                  {isLast ? null : <ArrowRight aria-hidden className="size-4" />}
                </Button>
              </div>
            </div>
          </Card>
        </form>

        <section aria-labelledby="ai-privacy" className="mt-6 flex gap-3 rounded-xl border border-line bg-surface p-5 text-sm">
          <ShieldCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-accent" />
          <div>
            <h2 id="ai-privacy" className="font-semibold text-ink">
              What the AI sees
            </h2>
            <p className="mt-1 text-ink-2">
              Only masked, combined totals, like your spending by category and your balances by account type, plus the answers you give here. It
              never sees your full account numbers or your bank username and password.
            </p>
            <p className="mt-2 text-ink-2">{READ_ONLY_NOTICE}</p>
          </div>
        </section>
      </main>
    </div>
  )
}

function StepProgress({ index, total, name }: { index: number; total: number; name: string }) {
  const label = `Step ${index + 1} of ${total}`
  return (
    <div className="mb-6">
      <p className="text-sm text-ink-2">
        <span className="font-semibold text-ink">{label}</span>
        <span aria-hidden> · </span>
        <span>{name}</span>
      </p>
      <div
        role="progressbar"
        aria-label="Setup progress"
        aria-valuemin={1}
        aria-valuemax={total}
        aria-valuenow={index + 1}
        aria-valuetext={`${label}: ${name}`}
        className="mt-2 grid gap-2"
        style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={cn('h-1.5 rounded-full', i <= index ? 'bg-accent' : 'bg-surface-3')} />
        ))}
      </div>
    </div>
  )
}
