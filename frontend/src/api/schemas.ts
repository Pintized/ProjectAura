/**
 * THE API CONTRACT between this frontend and the FastAPI backend.
 *
 * Every response is validated at runtime against these zod schemas (see http.ts). A backend
 * that drifts from the contract fails loudly with code "contract_mismatch" instead of
 * corrupting the UI. The TypeScript types used across the app are inferred from these
 * schemas, so this file is the single source of truth. Human-readable version:
 * docs/API_CONTRACT.md. The backend's Pydantic models should mirror these shapes.
 *
 * Conventions
 * - JSON field names are camelCase. (FastAPI: `alias_generator=to_camel`, `populate_by_name=True`.)
 * - Money is an integer number of **cents** in USD. Never a float.
 * - Transaction `amountCents` is signed: negative = money out (spending), positive = money in.
 * - Account balances follow the institution's sign: for `credit`, a positive balance is money owed.
 * - Timestamps are ISO-8601 with an offset or Z ("2026-10-07T20:15:00Z"). Calendar dates are "YYYY-MM-DD".
 * - Account numbers are never sent. Only `mask` (last 2–4 characters) is (Scope NFR3, FR-LLM-001).
 */
import { z } from 'zod'

const datetime = () => z.iso.datetime({ offset: true })
const date = () => z.iso.date()
const cents = () => z.int()
const month = () => z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected YYYY-MM')

/* ------------------------------------------------------------------ categories */

export const CATEGORY_IDS = [
  'income',
  'housing',
  'groceries',
  'dining',
  'transportation',
  'utilities',
  'subscriptions',
  'shopping',
  'health',
  'entertainment',
  'travel',
  'transfer',
  'other',
] as const
/** Unknown categories from a newer backend degrade to "other" instead of failing validation. */
export const CategoryIdSchema = z.enum(CATEGORY_IDS).catch('other')
export type CategoryId = (typeof CATEGORY_IDS)[number]

/** Categories a user can budget for (everything except income and transfers). */
export const SPENDING_CATEGORY_IDS = [
  'housing',
  'groceries',
  'dining',
  'transportation',
  'utilities',
  'subscriptions',
  'shopping',
  'health',
  'entertainment',
  'travel',
  'other',
] as const satisfies readonly CategoryId[]
export type SpendingCategoryId = (typeof SPENDING_CATEGORY_IDS)[number]

/* ------------------------------------------------------------------ errors */

/** Body of every non-2xx response: `{ "error": { … } }`. */
export const ApiErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
  }),
})
export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>

/* ------------------------------------------------------------------ auth & user (DATA-USER) */

export const RISK_TOLERANCES = ['conservative', 'moderate', 'aggressive'] as const
export const RiskToleranceSchema = z.enum(RISK_TOLERANCES)
export type RiskTolerance = z.infer<typeof RiskToleranceSchema>

export const GOAL_IDS = [
  'emergency_fund',
  'pay_off_debt',
  'save_for_home',
  'retirement',
  'invest_more',
  'reduce_spending',
  'travel',
  'education',
] as const
export const GoalIdSchema = z.enum(GOAL_IDS)
export type GoalId = z.infer<typeof GoalIdSchema>

export const UserSchema = z.object({
  id: z.string(),
  email: z.email(),
  displayName: z.string(),
  createdAt: datetime(),
  onboardingComplete: z.boolean(),
  riskTolerance: RiskToleranceSchema.nullable(),
  goals: z.array(GoalIdSchema),
  monthlyIncomeCents: cents().nullable(),
})
export type User = z.infer<typeof UserSchema>

/** Client-side password policy. The backend enforces the same rule and hashes with bcrypt/argon2 (NFR-SEC-001). */
export const PasswordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128, 'Use at most 128 characters')
  .regex(/[A-Za-z]/, 'Include at least one letter')
  .regex(/\d/, 'Include at least one number')
  // eslint-disable-next-line no-control-regex -- deliberately matching control characters
  .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), "Password can't contain control characters")

export const RegisterInputSchema = z.object({
  displayName: z.string().trim().min(1, 'Enter your name').max(60),
  email: z.email('Enter a valid email address'),
  password: PasswordSchema,
})
export type RegisterInput = z.infer<typeof RegisterInputSchema>

export const LoginInputSchema = z.object({
  email: z.email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
  /** Two-step sign-in: a 6-digit code from the authenticator app, or a backup code. Only sent when the server asks. */
  mfaCode: z.string().trim().max(16).optional(),
})
export type LoginInput = z.infer<typeof LoginInputSchema>

/* ------------------------------------------------------------------ two-step sign-in (Scope FR18, NFR4) */

export const MfaStatusSchema = z.object({
  enabled: z.boolean(),
  recoveryCodesLeft: z.number().int().min(0),
})
export type MfaStatus = z.infer<typeof MfaStatusSchema>

export const MfaEnrollSchema = z.object({
  secret: z.string().min(1),
  /** Shown as a QR code for the authenticator app. */
  otpauthUrl: z.string().startsWith('otpauth://'),
})
export type MfaEnroll = z.infer<typeof MfaEnrollSchema>

/** Backup codes, shown to the user once. */
export const MfaRecoveryCodesSchema = z.object({ recoveryCodes: z.array(z.string()) })
export type MfaRecoveryCodes = z.infer<typeof MfaRecoveryCodesSchema>

/** Turning two-step sign-in on: the first code from the app proves it is set up. */
export const MfaVerifyInputSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from your app'),
  password: z.string().min(1, 'Enter your password'),
})
export type MfaVerifyInput = z.infer<typeof MfaVerifyInputSchema>

/** Turning it off or replacing backup codes: a current code or a backup code, plus the password. */
export const MfaCodeInputSchema = z.object({
  code: z.string().trim().min(1, 'Enter a code from your app or a backup code').max(16, 'That code is too long'),
  password: z.string().min(1, 'Enter your password'),
})
export type MfaCodeInput = z.infer<typeof MfaCodeInputSchema>

/* ------------------------------------------------------------------ password reset (Scope FR18) */

export const ForgotPasswordInputSchema = z.object({ email: z.email('Enter a valid email address') })
export type ForgotPasswordInput = z.infer<typeof ForgotPasswordInputSchema>

export const ResetPasswordInputSchema = z.object({
  token: z.string().min(1).max(128),
  password: PasswordSchema,
})
export type ResetPasswordInput = z.infer<typeof ResetPasswordInputSchema>

export const UpdateProfileInputSchema = z
  .object({
    displayName: z.string().trim().min(1).max(60),
    riskTolerance: RiskToleranceSchema,
    goals: z.array(GoalIdSchema).max(GOAL_IDS.length),
    monthlyIncomeCents: cents().min(0).nullable(),
    onboardingComplete: z.boolean(),
  })
  .partial()
export type UpdateProfileInput = z.infer<typeof UpdateProfileInputSchema>

export const PreferencesSchema = z.object({
  /** UC-BUD-01: show the 95% budget alert. */
  budgetAlertsEnabled: z.boolean(),
  /** Whether risk tolerance, goals, and the self-reported monthly income are included in the (masked) AI context. */
  aiUsesProfile: z.boolean(),
  /** FR3 (Scope): daily scheduled refresh vs manual only. */
  refreshCadence: z.enum(['daily', 'manual']),
})
export type Preferences = z.infer<typeof PreferencesSchema>
export const UpdatePreferencesInputSchema = PreferencesSchema.partial()
export type UpdatePreferencesInput = z.infer<typeof UpdatePreferencesInputSchema>

/* ------------------------------------------------------------------ accounts & linking (INT-001) */

export const ACCOUNT_TYPES = ['checking', 'savings', 'credit', 'investment'] as const
export const AccountTypeSchema = z.enum(ACCOUNT_TYPES)
export type AccountType = z.infer<typeof AccountTypeSchema>

export const AccountSchema = z.object({
  id: z.string(),
  institutionId: z.string(),
  institutionName: z.string(),
  name: z.string(),
  /** Last 2–4 characters of the account number (Plaid masks can be alphanumeric). Never the full number. */
  mask: z.string().regex(/^[A-Za-z0-9]{2,4}$/),
  type: AccountTypeSchema,
  currentBalanceCents: cents(),
  availableBalanceCents: cents().nullable(),
  currency: z.literal('USD'),
  /** ok = fresh; stale = last refresh failed, data is last-known-good (NFR-REL-001); error = relink needed. */
  status: z.enum(['ok', 'stale', 'error']),
  lastSyncedAt: datetime(),
})
export type Account = z.infer<typeof AccountSchema>
export const AccountListSchema = z.object({ items: z.array(AccountSchema) })

export const LinkTokenSchema = z.object({
  linkToken: z.string(),
  expiresAt: datetime(),
  environment: z.enum(['sandbox', 'development', 'production']),
})
export type LinkToken = z.infer<typeof LinkTokenSchema>

export const ExchangeInputSchema = z.object({
  publicToken: z.string().min(1),
  institutionId: z.string().min(1),
  institutionName: z.string().min(1),
})
export type ExchangeInput = z.infer<typeof ExchangeInputSchema>
export const ExchangeResultSchema = z.object({ accounts: z.array(AccountSchema) })

export const RefreshResultSchema = z.object({
  refreshedAt: datetime(),
  accounts: z.array(AccountSchema),
})
export type RefreshResult = z.infer<typeof RefreshResultSchema>

/* ------------------------------------------------------------------ transactions (DATA-TXN) */

export const TransactionSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  date: date(),
  description: z.string(),
  merchantName: z.string().nullable(),
  amountCents: cents(),
  category: CategoryIdSchema,
  /** auto = categorized by the system; user = manual override (Scope FR5). */
  categorySource: z.enum(['auto', 'user']),
  pending: z.boolean(),
})
export type Transaction = z.infer<typeof TransactionSchema>

export const TransactionPageSchema = z.object({
  items: z.array(TransactionSchema),
  page: z.int().min(1),
  pageSize: z.int().min(1),
  total: z.int().min(0),
})
export type TransactionPage = z.infer<typeof TransactionPageSchema>

export interface TransactionQuery {
  accountId?: string
  category?: CategoryId
  search?: string
  from?: string // YYYY-MM-DD inclusive
  to?: string // YYYY-MM-DD inclusive
  page?: number
  pageSize?: number
}

export const UpdateTransactionInputSchema = z.object({ category: z.enum(CATEGORY_IDS) })
export type UpdateTransactionInput = z.infer<typeof UpdateTransactionInputSchema>

/* ------------------------------------------------------------------ dashboard summary */

/** Scope FR7: selectable week / month / year ranges (plus a quarter). */
export const SUMMARY_RANGES = ['7d', '30d', '90d', '12m'] as const
export type SummaryRange = (typeof SUMMARY_RANGES)[number]

export const SummarySchema = z.object({
  asOf: datetime(),
  /** Oldest lastSyncedAt across linked accounts; null when no accounts are linked. */
  lastSyncedAt: datetime().nullable(),
  /** True when any account is stale, meaning this summary is last-known-good data. */
  stale: z.boolean(),
  range: z.enum(SUMMARY_RANGES),
  netWorthCents: cents(),
  cashCents: cents(),
  investmentsCents: cents(),
  debtCents: cents(),
  incomeCents: cents(),
  spendingCents: cents(),
  /** Positive amounts, sorted descending. Excludes income and transfers. */
  spendingByCategory: z.array(z.object({ category: CategoryIdSchema, amountCents: cents() })),
  /** Last 6 calendar months, oldest first. */
  cashflow: z.array(z.object({ month: month(), incomeCents: cents(), spendingCents: cents() })),
  /** Weekly points, oldest first. */
  netWorthHistory: z.array(z.object({ date: date(), netWorthCents: cents() })),
})
export type Summary = z.infer<typeof SummarySchema>

/* ------------------------------------------------------------------ investments */

export const ASSET_CLASSES = ['stocks', 'bonds', 'cash', 'other'] as const
export const AssetClassSchema = z.enum(ASSET_CLASSES)
export type AssetClass = z.infer<typeof AssetClassSchema>

export const InvestmentsSchema = z.object({
  asOf: datetime(),
  totalValueCents: cents(),
  allocation: z.array(z.object({ assetClass: AssetClassSchema, valueCents: cents(), ratio: z.number().min(0).max(1) })),
  holdings: z.array(
    z.object({
      id: z.string(),
      accountId: z.string(),
      symbol: z.string(),
      name: z.string(),
      assetClass: AssetClassSchema,
      quantity: z.number(),
      priceCents: cents(),
      valueCents: cents(),
      costBasisCents: cents().nullable(),
    }),
  ),
  /** Weekly portfolio value, oldest first. */
  performance: z.array(z.object({ date: date(), valueCents: cents() })),
})
export type Investments = z.infer<typeof InvestmentsSchema>
export type Holding = Investments['holdings'][number]

/* ------------------------------------------------------------------ AI outputs (INT-002) */

/** Any short AI-generated text. Always carries the disclaimer it must be displayed with (FR14). */
export const AiTextSchema = z.object({
  text: z.string(),
  generatedAt: datetime(),
  disclaimer: z.string(),
})
export type AiText = z.infer<typeof AiTextSchema>

/* ------------------------------------------------------------------ budgets (DATA-BUD, UC-BUD-01) */

export const BudgetStatusSchema = z.object({
  id: z.string(),
  category: CategoryIdSchema,
  limitCents: cents().positive(),
  month: month(),
  spentCents: cents().min(0),
  /** spent / limit, which can exceed 1. */
  ratio: z.number().min(0),
  /** warning: ratio ≥ 0.95 (UC-BUD-01 step 3); exceeded: ratio ≥ 1. */
  level: z.enum(['ok', 'warning', 'exceeded']),
  /** UC-BUD-01 step 4: the LLM's tactical tip, present when level ≠ ok and AI is available. */
  recommendation: AiTextSchema.nullable(),
  createdAt: datetime(),
})
export type BudgetStatus = z.infer<typeof BudgetStatusSchema>
export const BudgetListSchema = z.object({ month: month(), items: z.array(BudgetStatusSchema) })
export type BudgetList = z.infer<typeof BudgetListSchema>

/** FR-BUD-003: amount must be > 0 (the backend rejects 0/negative with 422 and creates no partial record). */
export const BudgetLimitCentsSchema = z.int('Enter a whole number of cents').positive('Budget must be greater than $0')
export const CreateBudgetInputSchema = z.object({
  category: z.enum(SPENDING_CATEGORY_IDS),
  limitCents: BudgetLimitCentsSchema,
})
export type CreateBudgetInput = z.infer<typeof CreateBudgetInputSchema>
export const UpdateBudgetInputSchema = z.object({ limitCents: BudgetLimitCentsSchema })
export type UpdateBudgetInput = z.infer<typeof UpdateBudgetInputSchema>

/* ------------------------------------------------------------------ financial plan (G-02, F-03, SC-03) */

export const FinancialPlanSchema = z.object({
  id: z.string(),
  generatedAt: datetime(),
  /** When the underlying account data was last synced. The plan reasons only from that data. */
  dataAsOf: datetime(),
  model: z.string(),
  promptVersion: z.string(),
  summary: z.string(),
  healthLabel: z.enum(['needs_attention', 'on_track', 'strong']),
  patterns: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      trend: z.enum(['up', 'down', 'flat']),
      category: CategoryIdSchema.nullable(),
    }),
  ),
  steps: z.array(
    z.object({
      id: z.string(),
      priority: z.int().min(1),
      title: z.string(),
      detail: z.string(),
      area: z.enum(['savings', 'spending', 'investing', 'debt']),
    }),
  ),
  /** SC-03 / Scope FR11: the plan includes all three of the following. */
  savingsGoal: z.object({
    title: z.string(),
    targetCents: cents(),
    currentCents: cents(),
    monthlyContributionCents: cents(),
    targetDate: date(),
    rationale: z.string(),
  }),
  spendingAdjustment: z.object({
    category: CategoryIdSchema,
    currentMonthlyCents: cents(),
    suggestedMonthlyCents: cents(),
    rationale: z.string(),
  }),
  investmentComment: z.object({
    riskTolerance: RiskToleranceSchema.nullable(),
    text: z.string(),
  }),
  disclaimer: z.string(),
})
export type FinancialPlan = z.infer<typeof FinancialPlanSchema>

/* ------------------------------------------------------------------ assistant chat (UC-LLM-01) */

export const ChatMessageSchema = z.object({
  id: z.string(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  createdAt: datetime(),
  /** Present on assistant messages (FR14). */
  disclaimer: z.string().nullable(),
})
export type ChatMessage = z.infer<typeof ChatMessageSchema>
export const ChatHistorySchema = z.object({ items: z.array(ChatMessageSchema) })

export const SendMessageInputSchema = z.object({
  content: z.string().trim().min(1, 'Type a question').max(1000, 'Keep questions under 1,000 characters'),
})
export type SendMessageInput = z.infer<typeof SendMessageInputSchema>
export const SendMessageResultSchema = z.object({ userMessage: ChatMessageSchema, reply: ChatMessageSchema })
export type SendMessageResult = z.infer<typeof SendMessageResultSchema>
