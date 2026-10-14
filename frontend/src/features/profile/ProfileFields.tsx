/**
 * Financial-profile fields shared by onboarding (Scope FR19) and the Profile page (DATA-USER).
 * RiskToleranceField and GoalsField are controlled (value/onChange), so they plug into
 * react-hook-form through <Controller>. MonthlyIncomeField spreads `register()` straight onto
 * its input.
 */
import { type ComponentPropsWithRef, type ReactNode, type Ref, useId } from 'react'
import { GOAL_IDS, type GoalId, RISK_TOLERANCES, type RiskTolerance } from '@/api/schemas'
import { Term } from '@/components/Term'
import { Field, Input } from '@/components/ui/Field'
import { cn } from '@/lib/cn'
import { GOAL_OPTIONS, RISK_OPTIONS } from './profileOptions'
import { RadioCards } from '@/components/ui/RadioCards'

const RISK_CHOICES = RISK_TOLERANCES.map((value) => ({ value, ...RISK_OPTIONS[value] }))

interface ControlledFieldProps<T> {
  value: T
  onChange: (value: T) => void
  onBlur?: () => void
  name?: string
  error?: string
  hint?: ReactNode
  required?: boolean
  inputRef?: Ref<HTMLInputElement>
  className?: string
}

export function RiskToleranceField({
  value,
  onChange,
  hint = 'There’s no wrong answer. Pick the one that sounds most like you.',
  optionsClassName,
  ...props
}: Omit<ControlledFieldProps<RiskTolerance | null | undefined>, 'onChange'> & { onChange: (value: RiskTolerance) => void; optionsClassName?: string }) {
  return (
    <RadioCards
      legend={
        <>
          Your <Term term="risk tolerance">risk tolerance</Term>
        </>
      }
      hint={hint}
      options={RISK_CHOICES}
      value={value}
      onChange={onChange}
      optionsClassName={optionsClassName}
      {...props}
    />
  )
}

export function GoalsField({
  value,
  onChange,
  onBlur,
  name,
  error,
  hint = 'Choose as many as you like. Your plan focuses on these first.',
  required,
  inputRef,
  className,
}: ControlledFieldProps<GoalId[]>) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  const errorId = error ? `${id}-error` : undefined
  const toggle = (goal: GoalId, checked: boolean) => {
    const next = checked ? [...value, goal] : value.filter((g) => g !== goal)
    // Keep the canonical order so saved answers don't depend on click order.
    onChange(GOAL_IDS.filter((g) => next.includes(g)))
  }
  return (
    <fieldset aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined} className={cn('min-w-0', className)}>
      <legend className="text-sm font-medium text-ink">
        Your goals
        {required ? <span className="font-normal text-ink-3"> (choose at least one)</span> : null}
      </legend>
      {hint ? (
        <p id={hintId} className="mt-1 text-sm text-ink-3">
          {hint}
        </p>
      ) : null}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {GOAL_IDS.map((goal, index) => {
          const optionId = `${id}-${goal}`
          const checked = value.includes(goal)
          return (
            <div
              key={goal}
              className={cn(
                'relative flex items-start gap-3 rounded-lg border p-4 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-focus',
                checked ? 'border-accent bg-accent-soft' : 'border-control-border bg-surface hover:bg-surface-2',
                error && 'border-bad',
              )}
            >
              <input
                ref={index === 0 ? inputRef : undefined}
                type="checkbox"
                id={optionId}
                name={name ?? id}
                value={goal}
                checked={checked}
                onChange={(event) => toggle(goal, event.target.checked)}
                onBlur={onBlur}
                aria-describedby={[`${optionId}-d`, errorId].filter(Boolean).join(' ')}
                className="mt-0.5 size-4 shrink-0 accent-accent"
              />
              <div className="min-w-0">
                <label htmlFor={optionId} className="block cursor-pointer text-sm font-semibold text-ink after:absolute after:inset-0 after:rounded-lg">
                  {GOAL_OPTIONS[goal].label}
                </label>
                <p id={`${optionId}-d`} className="mt-1 text-sm text-ink-2">
                  {GOAL_OPTIONS[goal].description}
                </p>
              </div>
            </div>
          )
        })}
      </div>
      {error ? (
        <p id={errorId} role="alert" className="mt-2 text-sm font-medium text-bad">
          {error}
        </p>
      ) : null}
    </fieldset>
  )
}

/** Optional monthly take-home pay, typed in dollars. Convert with incomeInputToCents() on submit. */
export function MonthlyIncomeField({
  error,
  label = 'Monthly take-home pay (optional)',
  hint = 'In dollars: what lands in your bank account each month after taxes.',
  className,
  ...inputProps
}: { error?: string; label?: ReactNode; hint?: ReactNode } & Omit<ComponentPropsWithRef<'input'>, 'type' | 'id'>) {
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      {({ id, describedBy, invalid }) => (
        <div className="relative max-w-xs">
          <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 flex w-8 items-center justify-center text-sm text-ink-3">
            $
          </span>
          <Input
            id={id}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="4,500"
            aria-describedby={describedBy}
            aria-invalid={invalid}
            className="pl-7 tabular"
            {...inputProps}
          />
        </div>
      )}
    </Field>
  )
}
