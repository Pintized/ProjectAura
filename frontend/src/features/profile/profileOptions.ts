/**
 * Plain-language copy and form helpers for the financial-profile answers (DATA-USER) that the
 * onboarding questionnaire (Scope FR19) and the Profile page share.
 */
import { z } from 'zod'
import { errorMessage, isApiError } from '@/api/http'
import { type GoalId, GoalIdSchema, RISK_TOLERANCES, type RiskTolerance, type User } from '@/api/schemas'
import { dollarsToCents } from '@/lib/format'

export const RISK_OPTIONS: Record<RiskTolerance, { label: string; description: string }> = {
  conservative: {
    label: 'Conservative',
    description: 'I’d rather grow slowly than see my balance drop, even for a short time.',
  },
  moderate: {
    label: 'Moderate',
    description: 'I’m fine with some ups and downs if my money grows a bit faster over the years.',
  },
  aggressive: {
    label: 'Aggressive',
    description: 'I can ride out big drops for a chance at the most growth over the long run.',
  },
}

export const GOAL_OPTIONS: Record<GoalId, { label: string; description: string }> = {
  emergency_fund: { label: 'Build an emergency fund', description: 'Savings for surprises like a car repair or a job loss.' },
  pay_off_debt: { label: 'Pay off debt', description: 'Credit cards, loans, or other balances you owe.' },
  save_for_home: { label: 'Save for a home', description: 'A down payment or other costs of buying a home.' },
  retirement: { label: 'Save for retirement', description: 'Money set aside for later in life.' },
  invest_more: { label: 'Invest more', description: 'Grow your money over the long term.' },
  reduce_spending: { label: 'Spend less', description: 'Find room in your monthly spending.' },
  travel: { label: 'Save for travel', description: 'Trips and time off.' },
  education: { label: 'Pay for education', description: 'School, courses, or a child’s education.' },
}

/** Anything above this per month is almost certainly a typo (e.g. a yearly figure or extra zeros). */
const MAX_MONTHLY_INCOME_CENTS = 1_000_000_00

/**
 * Dollar amounts the way people type them: "4500", "4,500", "$4,500.50". Rejects what Number()
 * would otherwise accept but nobody means as money ("1e3", "0x10", "-0", "1,2,3", "12.345").
 */
const DOLLARS_PATTERN = /^\$?\s*(\d{1,3}(,\d{3})+|\d+)(\.\d{0,2})?$/

/** Typed dollars → cents. Blank means "prefer not to say" (null); anything that isn't a plain amount is null too. */
export function incomeInputToCents(input: string): number | null {
  const trimmed = input.trim()
  return trimmed !== '' && DOLLARS_PATTERN.test(trimmed) ? dollarsToCents(trimmed) : null
}

/** Cents → the plain number a user would type ("5200" or "5200.50"), for prefilling the input. */
export function centsToIncomeInput(cents: number | null): string {
  if (cents === null) return ''
  const dollars = cents / 100
  return Number.isInteger(dollars) ? String(dollars) : dollars.toFixed(2)
}

/** Form-side rule for the optional monthly income input (kept as text until submit). */
export const MonthlyIncomeInputSchema = z.string().superRefine((value, ctx) => {
  if (value.trim() === '') return
  const cents = incomeInputToCents(value)
  if (cents === null) {
    ctx.addIssue({ code: 'custom', message: 'Enter an amount like 4,500, or leave it blank' })
  } else if (cents > MAX_MONTHLY_INCOME_CENTS) {
    ctx.addIssue({ code: 'custom', message: 'That looks too high for one month. Check for extra zeros.' })
  }
})

export const RiskToleranceInputSchema = z.enum(RISK_TOLERANCES, { error: 'Choose the option that fits you best' })
export const GoalsInputSchema = z.array(GoalIdSchema).min(1, 'Choose at least one goal')

/** Server field names that the profile forms show under a differently named input. */
export const SERVER_FIELD_ALIASES: Record<string, string> = { monthlyIncomeCents: 'monthlyIncome' }

/**
 * Sorts a failed save's server errors (422 validation_error fieldErrors) into messages for the
 * inputs the form shows and a form-level message for everything else, so nothing is dropped.
 * Keys that match no input, such as a model-level "body" error, end up in `formMessage`.
 * `formMessage` is undefined only when every error is already shown under an input.
 */
export function sortServerErrors<F extends string>(error: unknown, isFormField: (name: string) => name is F) {
  const onFields: Partial<Record<F, string>> = {}
  const unmatched: string[] = []
  if (!error) return { onFields, formMessage: undefined }
  for (const [key, messages] of Object.entries((isApiError(error) && error.fieldErrors) || {})) {
    const base = key.split('.')[0] ?? key // "goals.0" → "goals"
    const name = SERVER_FIELD_ALIASES[base] ?? base
    if (isFormField(name)) onFields[name] ??= messages[0] ?? 'Check this answer.'
    else unmatched.push(...messages)
  }
  const formMessage = unmatched.length > 0 ? unmatched.join(' ') : Object.keys(onFields).length > 0 ? undefined : errorMessage(error)
  return { onFields, formMessage }
}

/** Default form values for the shared financial-profile fields, prefilled from the user. */
export function financialDefaults(user: User | null | undefined) {
  return {
    riskTolerance: user?.riskTolerance ?? undefined,
    goals: user?.goals ?? [],
    monthlyIncome: centsToIncomeInput(user?.monthlyIncomeCents ?? null),
  }
}
