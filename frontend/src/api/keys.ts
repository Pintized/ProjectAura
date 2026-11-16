import type { SummaryRange, TransactionQuery } from './schemas'

/** TanStack Query cache keys. Hierarchical, so invalidating ['transactions'] hits every page/filter. */
export const qk = {
  me: ['auth', 'me'] as const,
  mfa: ['auth', 'mfa'] as const,
  preferences: ['me', 'preferences'] as const,
  accounts: ['accounts'] as const,
  transactionsAll: ['transactions'] as const,
  transactions: (query: TransactionQuery) => ['transactions', query] as const,
  summaryAll: ['summary'] as const,
  summary: (range: SummaryRange) => ['summary', range] as const,
  investments: ['investments'] as const,
  budgetsAll: ['budgets'] as const,
  budgets: (month?: string) => ['budgets', month ?? 'current'] as const,
  plan: ['insights', 'plan'] as const,
  chat: ['assistant', 'messages'] as const,
}

/** Everything derived from account data, invalidated after link/unlink/refresh/recategorize. */
export const accountDerivedKeys = [qk.accounts, qk.transactionsAll, qk.summaryAll, qk.investments, qk.budgetsAll] as const
