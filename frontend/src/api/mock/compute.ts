/**
 * Server-side aggregations the real backend will also have to perform. The mock and the
 * future FastAPI service should agree on these definitions (documented in docs/API_CONTRACT.md):
 *  - "spending" = outflows (amount < 0) in any category except income and transfer
 *  - "income"   = inflows (amount > 0) categorized as income
 *  - transfers between the user's own accounts count as neither
 */
import { BUDGET_ALERT_THRESHOLD } from '@/lib/constants'
import type { AssetClass, BudgetStatus, CategoryId, Investments, Summary, SummaryRange } from '../schemas'
import { ASSET_CLASSES } from '../schemas'
import type { BudgetRecord, MockDb, Owned } from './db'
import type { Account, Transaction } from '../schemas'
import { addDays, addMonths, startOfDay, toDateOnly, toMonth } from './dates'

export interface UserData {
  accounts: Owned<Account>[]
  transactions: Owned<Transaction>[]
  db: MockDb
  userId: string
}

export function userData(db: MockDb, userId: string): UserData {
  return {
    db,
    userId,
    accounts: db.accounts.filter((a) => a.userId === userId),
    transactions: db.transactions.filter((t) => t.userId === userId),
  }
}

export const isSpending = (t: Transaction) => t.amountCents < 0 && t.category !== 'transfer' && t.category !== 'income'
export const isIncome = (t: Transaction) => t.amountCents > 0 && t.category === 'income'

export function inRange(t: Transaction, fromInclusive: string, toInclusive: string) {
  return t.date >= fromInclusive && t.date <= toInclusive
}

export function sumSpending(txns: Transaction[]): number {
  return -txns.filter(isSpending).reduce((s, t) => s + t.amountCents, 0)
}
export function sumIncome(txns: Transaction[]): number {
  return txns.filter(isIncome).reduce((s, t) => s + t.amountCents, 0)
}

export function spendingByCategory(txns: Transaction[]): Array<{ category: CategoryId; amountCents: number }> {
  const totals = new Map<CategoryId, number>()
  for (const t of txns) if (isSpending(t)) totals.set(t.category, (totals.get(t.category) ?? 0) - t.amountCents)
  return [...totals.entries()]
    .map(([category, amountCents]) => ({ category, amountCents }))
    .sort((a, b) => b.amountCents - a.amountCents)
}

/** The last `days` days ending today, inclusive. */
export function dayWindow(days: number, now = new Date(), offsetDays = 0) {
  const end = addDays(startOfDay(now), -offsetDays)
  return { from: toDateOnly(addDays(end, -(days - 1))), to: toDateOnly(end) }
}

export function balances(accounts: Account[]) {
  const sum = (types: Account['type'][]) =>
    accounts.filter((a) => types.includes(a.type)).reduce((s, a) => s + a.currentBalanceCents, 0)
  const cashCents = sum(['checking', 'savings'])
  const investmentsCents = sum(['investment'])
  const debtCents = sum(['credit'])
  return { cashCents, investmentsCents, debtCents, netWorthCents: cashCents + investmentsCents - debtCents }
}

const RANGE_DAYS: Record<SummaryRange, number> = { '7d': 7, '30d': 30, '90d': 90, '12m': 365 }

export function computeSummary(data: UserData, range: SummaryRange, now = new Date()): Summary {
  const { accounts, transactions } = data
  const { from, to } = dayWindow(RANGE_DAYS[range], now)
  const inWindow = transactions.filter((t) => inRange(t, from, to))
  const b = balances(accounts)

  // Cash flow by calendar month, last 6 months including the current partial month.
  const cashflow = Array.from({ length: 6 }, (_, i) => {
    const month = toMonth(addMonths(now, i - 5))
    const monthTxns = transactions.filter((t) => t.date.startsWith(month))
    return { month, incomeCents: sumIncome(monthTxns), spendingCents: sumSpending(monthTxns) }
  })

  return {
    asOf: now.toISOString(),
    lastSyncedAt: accounts.length ? accounts.map((a) => a.lastSyncedAt).sort()[0]! : null,
    stale: accounts.some((a) => a.status !== 'ok'),
    range,
    ...b,
    incomeCents: sumIncome(inWindow),
    spendingCents: sumSpending(inWindow),
    spendingByCategory: spendingByCategory(inWindow),
    cashflow,
    netWorthHistory: netWorthHistory(data, now),
  }
}

/** Weekly net worth for 26 weeks, reconstructed backward from today's balances. */
export function netWorthHistory(data: UserData, now = new Date()) {
  const { accounts, transactions, db, userId } = data
  const perf = db.performance[userId] ?? []
  const cashIds = new Set(accounts.filter((a) => a.type === 'checking' || a.type === 'savings').map((a) => a.id))
  const creditIds = new Set(accounts.filter((a) => a.type === 'credit').map((a) => a.id))
  const today = startOfDay(now)
  const b = balances(accounts)
  const points: Array<{ date: string; netWorthCents: number }> = []
  for (let w = 25; w >= 0; w--) {
    const date = toDateOnly(addDays(today, -7 * w))
    const after = transactions.filter((t) => t.date > date)
    const cash = b.cashCents - after.filter((t) => cashIds.has(t.accountId)).reduce((s, t) => s + t.amountCents, 0)
    const owed = b.debtCents + after.filter((t) => creditIds.has(t.accountId)).reduce((s, t) => s + t.amountCents, 0)
    const inv = perf.length ? (perf.filter((p) => p.date <= date).at(-1) ?? perf[0]!).valueCents : 0
    points.push({ date, netWorthCents: cash + inv - owed })
  }
  return points
}

export function computeInvestments(data: UserData, now = new Date()): Investments {
  const holdings = data.db.holdings.filter((h) => h.userId === data.userId)
  const totalValueCents = holdings.reduce((s, h) => s + h.valueCents, 0)
  const allocation = ASSET_CLASSES.map((assetClass: AssetClass) => {
    const valueCents = holdings.filter((h) => h.assetClass === assetClass).reduce((s, h) => s + h.valueCents, 0)
    return { assetClass, valueCents, ratio: totalValueCents ? valueCents / totalValueCents : 0 }
  }).filter((a) => a.valueCents > 0)
  return {
    asOf: now.toISOString(),
    totalValueCents,
    allocation,
    holdings: holdings.map(({ userId: _u, ...h }) => h),
    performance: data.db.performance[data.userId] ?? [],
  }
}

export function budgetStatus(
  budget: BudgetRecord,
  data: UserData,
  month: string,
  recommendation: BudgetStatus['recommendation'] = null,
): BudgetStatus {
  const spentCents = sumSpending(data.transactions.filter((t) => t.category === budget.category && t.date.startsWith(month)))
  const ratio = spentCents / budget.limitCents
  const level: BudgetStatus['level'] = ratio >= 1 ? 'exceeded' : ratio >= BUDGET_ALERT_THRESHOLD ? 'warning' : 'ok'
  return {
    id: budget.id,
    category: budget.category,
    limitCents: budget.limitCents,
    month,
    spentCents,
    ratio,
    level,
    recommendation: level === 'ok' ? null : recommendation,
    createdAt: budget.createdAt,
  }
}
