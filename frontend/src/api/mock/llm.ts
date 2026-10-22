/**
 * A deterministic stand-in for the LLM (INT-002) so the UI can be built and demoed with no
 * API key. It follows the same guardrails the real system prompt must enforce (Scope §7,
 * R-01): it reasons only from the user's aggregated data, phrases outputs as projections
 * rather than guarantees, and attaches the disclaimer to every output. Every figure it
 * states is computed from the mock data, so nothing is hallucinated.
 */
import { AI_DISCLAIMER } from '@/lib/constants'
import { formatDate, formatMoney, formatPercent, formatPercentUsed } from '@/lib/format'
import type { AiText, BudgetStatus, CategoryId, FinancialPlan, GoalId, RiskTolerance, User } from '../schemas'
import { addMonths, daysInMonth, toDateOnly } from './dates'
import {
  type UserData,
  balances,
  computeInvestments,
  dayWindow,
  inRange,
  isSpending,
  spendingByCategory,
  sumIncome,
  sumSpending,
} from './compute'
import { newId } from './db'

const LABEL: Record<CategoryId, string> = {
  income: 'income',
  housing: 'housing',
  groceries: 'groceries',
  dining: 'dining out',
  transportation: 'transportation',
  utilities: 'utilities',
  subscriptions: 'subscriptions',
  shopping: 'shopping',
  health: 'health',
  entertainment: 'entertainment',
  travel: 'travel',
  transfer: 'transfers',
  other: 'other spending',
}
const DISCRETIONARY: CategoryId[] = ['dining', 'shopping', 'entertainment', 'subscriptions', 'travel']
const ESSENTIAL: CategoryId[] = ['housing', 'groceries', 'utilities', 'transportation', 'health']
const STOCK_RANGE: Record<RiskTolerance, [number, number]> = {
  conservative: [0.3, 0.5],
  moderate: [0.5, 0.7],
  aggressive: [0.7, 0.9],
}

type PlanStep = Omit<FinancialPlan['steps'][number], 'id' | 'priority'>

/**
 * Scope FR19: the plan step each goal brings to the front. Goals with no matching step (saving for a
 * home, travel, …) leave the order alone.
 */
const GOAL_AREA: Partial<Record<GoalId, PlanStep['area']>> = {
  emergency_fund: 'savings',
  pay_off_debt: 'debt',
  reduce_spending: 'spending',
  invest_more: 'investing',
}

/**
 * Steps that serve one of the user's goals come first; everything else keeps the default order.
 * Goals are saved in a fixed order, not ranked, so the default order also breaks ties among them.
 */
function putGoalsFirst(steps: PlanStep[], goals: readonly GoalId[]): PlanStep[] {
  const areas = new Set(goals.map((goal) => GOAL_AREA[goal]))
  return [...steps.filter((step) => areas.has(step.area)), ...steps.filter((step) => !areas.has(step.area))]
}

const money = (c: number) => formatMoney(c, { whole: true })
const roundTo = (cents: number, step: number) => Math.round(cents / step) * step

function monthlyByCategory(data: UserData, now: Date) {
  const { from, to } = dayWindow(90, now)
  const txns = data.transactions.filter((t) => inRange(t, from, to))
  return new Map(spendingByCategory(txns).map((c) => [c.category, Math.round(c.amountCents / 3)]))
}

/* ------------------------------------------------------------------ UC-BUD-01 step 4 */

/**
 * Days left after today, worded by the same rules as the budget card's label (daysLeftLabel in
 * src/features/budgets/budgetForm.ts), because the tip is shown right under it.
 */
function daysLeftPhrase(daysLeft: number): string {
  if (daysLeft <= 0) return 'on the last day of the month'
  return daysLeft === 1 ? 'with 1 day left this month' : `with ${daysLeft} days left this month`
}

export function budgetTip(status: BudgetStatus, data: UserData, now = new Date()): AiText {
  const days = daysLeftPhrase(daysInMonth(now) - now.getDate())
  const monthTxns = data.transactions.filter(
    (t) => isSpending(t) && t.category === status.category && t.date.startsWith(status.month),
  )
  const avg = monthTxns.length ? Math.round(status.spentCents / monthTxns.length) : 0
  const label = LABEL[status.category]
  const remaining = status.limitCents - status.spentCents
  const text =
    status.level === 'exceeded'
      ? `You're ${money(-remaining)} over your ${money(status.limitCents)} ${label} budget ${days}. ` +
        `Your typical ${label} purchase is about ${money(avg)}, so pausing ${label} for the rest of the month, or swapping a few purchases ` +
        `for lower-cost options, would keep the overage from growing.`
      : `You've used ${formatPercentUsed(status.ratio)} of your ${money(status.limitCents)} ${label} budget ${days}. ` +
        (remaining < avg
          ? `That leaves ${money(remaining)}, less than one typical ${label} purchase (about ${money(avg)}). `
          : `That leaves ${money(remaining)}, about ${Math.floor(remaining / Math.max(avg, 1))} more purchases at your usual ${money(avg)}. `) +
        `Planning the rest of the month's ${label} ahead of time can keep you under the limit.`
  return { text, generatedAt: now.toISOString(), disclaimer: AI_DISCLAIMER }
}

/* ------------------------------------------------------------------ G-02 / SC-03 financial plan */

export function generatePlan(user: User, data: UserData, useProfile: boolean, now = new Date()): FinancialPlan {
  // Profile answers reach the AI only while "Use my profile in AI answers" is on (FR-LLM-001,
  // contract §6.1): risk tolerance shapes the investment comment, goals order the steps (Scope
  // FR19), and a self-reported take-home income replaces the estimate from deposits.
  const risk = useProfile ? user.riskTolerance : null
  const goals = useProfile ? user.goals : []
  const reportedIncome = useProfile ? user.monthlyIncomeCents : null

  const { from, to } = dayWindow(90, now)
  const last90 = data.transactions.filter((t) => inRange(t, from, to))
  const monthlyIncome = reportedIncome ?? Math.round(sumIncome(last90) / 3)
  const monthlySpend = Math.round(sumSpending(last90) / 3)
  const savingsRate = monthlyIncome > 0 ? (monthlyIncome - monthlySpend) / monthlyIncome : 0
  const byCat = monthlyByCategory(data, now)
  const b = balances(data.accounts)

  // Emergency fund goal: 3 months of essentials (6 if 3 is already met).
  const essentials = ESSENTIAL.reduce((s, c) => s + (byCat.get(c) ?? 0), 0)
  const savingsBalance = data.accounts.filter((a) => a.type === 'savings').reduce((s, a) => s + a.currentBalanceCents, 0)
  const months = savingsBalance >= essentials * 3 ? 6 : 3
  const target = Math.max(roundTo(essentials * months, 10_000), 100_000)
  const gap = Math.max(0, target - savingsBalance)
  const surplus = Math.max(0, monthlyIncome - monthlySpend)
  const contribution = gap === 0 ? 0 : Math.max(5_000, roundTo(Math.min(gap / 12, Math.max(surplus * 0.5, 5_000)), 1_000))
  const monthsToGoal = contribution > 0 ? Math.ceil(gap / contribution) : 0
  const targetDate = toDateOnly(addMonths(now, Math.max(1, monthsToGoal)))

  // Spending adjustment: the largest discretionary category, trimmed about 15%.
  const topDiscretionary = DISCRETIONARY.map((c) => ({ c, v: byCat.get(c) ?? 0 })).sort((x, y) => y.v - x.v)[0]
  const adjCategory = topDiscretionary && topDiscretionary.v > 0 ? topDiscretionary.c : 'dining'
  const adjCurrent = byCat.get(adjCategory) ?? 0
  const adjSuggested = roundTo(adjCurrent * 0.85, 500)

  // Patterns.
  const patterns: FinancialPlan['patterns'] = []
  const recent = dayWindow(30, now)
  const prior = dayWindow(60, now, 30)
  const recentSpend = (c: CategoryId) => sumSpending(data.transactions.filter((t) => t.category === c && inRange(t, recent.from, recent.to)))
  const priorMonthly = (c: CategoryId) => sumSpending(data.transactions.filter((t) => t.category === c && inRange(t, prior.from, prior.to))) / 2
  for (const c of ['subscriptions', 'dining', 'shopping'] as CategoryId[]) {
    const r = recentSpend(c)
    const p = priorMonthly(c)
    if (p > 0 && Math.abs(r - p) / p >= 0.1) {
      const up = r > p
      patterns.push({
        id: newId('pat'),
        text: `${capitalize(LABEL[c])} ${up ? 'grew' : 'fell'} ${formatPercent(Math.abs(r - p) / p)} in the last 30 days (${money(r)} vs. about ${money(p)} a month before).`,
        trend: up ? 'up' : 'down',
        category: c,
      })
    }
  }
  const top = [...byCat.entries()].sort((x, y) => y[1] - x[1])[0]
  if (top && monthlySpend > 0) {
    patterns.unshift({
      id: newId('pat'),
      text: `${capitalize(LABEL[top[0]])} is your largest expense at about ${money(top[1])} a month (${formatPercent(top[1] / monthlySpend)} of spending).`,
      trend: 'flat',
      category: top[0],
    })
  }

  // Investments.
  const inv = computeInvestments(data, now)
  const stocks = inv.allocation.find((a) => a.assetClass === 'stocks')?.ratio ?? 0
  const bonds = inv.allocation.find((a) => a.assetClass === 'bonds')?.ratio ?? 0
  const cash = inv.allocation.find((a) => a.assetClass === 'cash')?.ratio ?? 0
  let investmentText: string
  let investmentOutOfRange = false
  if (inv.totalValueCents === 0) {
    investmentText =
      'No investment account is linked yet, so there is no allocation to comment on. Linking a brokerage account would let this plan include your investments.'
  } else {
    const mix = `${formatPercent(stocks)} stocks, ${formatPercent(bonds)} bonds, and ${formatPercent(cash)} cash`
    if (risk) {
      const [lo, hi] = STOCK_RANGE[risk]
      investmentOutOfRange = stocks < lo || stocks > hi
      const position = stocks > hi ? 'leans more growth-oriented than' : stocks < lo ? 'is more conservative than' : 'is within'
      investmentText =
        `Your ${money(inv.totalValueCents)} portfolio is ${mix}. For a ${risk} risk tolerance, educational guides commonly describe ` +
        `a ${formatPercent(lo)}–${formatPercent(hi)} stock range, so your mix ${position} that range. ` +
        `Past performance doesn't predict future results; consider reviewing any change with a licensed advisor.`
    } else {
      investmentText = `Your ${money(inv.totalValueCents)} portfolio is ${mix}. Set your risk tolerance in your profile to see how this mix compares with common guidelines.`
    }
  }

  // Prioritized steps.
  const steps: PlanStep[] = []
  if (gap > 0)
    steps.push({
      area: 'savings',
      title: `Build a ${months}-month emergency fund`,
      detail: `Setting aside about ${money(contribution)} a month would grow savings from ${money(savingsBalance)} to ${money(target)} by around ${formatDate(targetDate)}, if your income and spending stay similar. You can schedule this as an automatic transfer at your bank. Aura Economics is read-only and won't move money.`,
    })
  if (adjCurrent > 0)
    steps.push({
      area: 'spending',
      title: `Trim ${LABEL[adjCategory]} to about ${money(adjSuggested)} a month`,
      detail: `You've averaged ${money(adjCurrent)} a month on ${LABEL[adjCategory]} over the last 90 days. Bringing it to ${money(adjSuggested)} frees up about ${money(adjCurrent - adjSuggested)} a month for your goals.`,
    })
  const subs = patterns.find((p) => p.category === 'subscriptions' && p.trend === 'up')
  if (subs)
    steps.push({
      area: 'spending',
      title: 'Review recent subscriptions',
      detail: `${subs.text} Cancel any you don't use regularly.`,
    })
  if (investmentOutOfRange)
    steps.push({
      area: 'investing',
      title: 'Check that your investment mix matches your comfort level',
      detail: 'Your stock allocation sits outside the common range for your stated risk tolerance. Revisit your risk tolerance or your mix, ideally with a licensed advisor.',
    })
  if (b.debtCents > 0)
    steps.push({
      area: 'debt',
      title: 'Keep paying your card in full each month',
      detail: `You currently owe ${money(b.debtCents)} on credit cards. Paying the full statement balance each month avoids interest charges.`,
    })

  const healthLabel: FinancialPlan['healthLabel'] = savingsRate < 0.05 ? 'needs_attention' : savingsRate < 0.15 ? 'on_track' : 'strong'
  const kept = formatPercent(Math.max(0, savingsRate))
  const summary =
    (reportedIncome === null
      ? `Over the last 90 days you brought in about ${money(monthlyIncome)} a month and spent about ${money(monthlySpend)}, ` +
        `keeping roughly ${kept} of your income. `
      : `You told us you take home about ${money(reportedIncome)} a month, so this plan uses that instead of your deposits. ` +
        `Over the last 90 days you spent about ${money(monthlySpend)} a month, keeping roughly ${kept} of that income. `) +
    (top ? `Your largest expense is ${LABEL[top[0]]}. ` : '') +
    `Your net worth across ${data.accounts.length} linked account${data.accounts.length === 1 ? '' : 's'} is ${money(b.netWorthCents)}. ` +
    `These figures are projections based on your recent activity${reportedIncome === null ? '' : ' and the income you entered'}, not guarantees.`

  return {
    id: newId('plan'),
    generatedAt: now.toISOString(),
    dataAsOf: data.accounts.map((a) => a.lastSyncedAt).sort()[0] ?? now.toISOString(),
    model: 'mock-llm',
    // v2: goals order the steps and a self-reported income is used (when the profile may be used).
    promptVersion: 'plan-v2',
    summary,
    healthLabel,
    patterns: patterns.slice(0, 4),
    steps: putGoalsFirst(steps, goals).map((s, i) => ({ ...s, id: newId('step'), priority: i + 1 })),
    savingsGoal: {
      title: `${months}-month emergency fund`,
      targetCents: target,
      currentCents: savingsBalance,
      monthlyContributionCents: contribution,
      targetDate,
      rationale: `Based on about ${money(essentials)} a month in essential costs (housing, groceries, utilities, transportation, and health) over the last 90 days.`,
    },
    spendingAdjustment: {
      category: adjCategory,
      currentMonthlyCents: adjCurrent,
      suggestedMonthlyCents: adjSuggested,
      rationale: `${capitalize(LABEL[adjCategory])} is your largest flexible expense, so a modest 15% reduction has the biggest impact with the least disruption.`,
    },
    investmentComment: { riskTolerance: risk, text: investmentText },
    disclaimer: AI_DISCLAIMER,
  }
}

/* ------------------------------------------------------------------ UC-LLM-01 chat */

const CATEGORY_KEYWORDS: Array<[CategoryId, RegExp]> = [
  ['subscriptions', /subscri|streaming/],
  ['groceries', /grocer|supermarket|food at home/],
  ['dining', /dining|restaurant|eat(ing)? out|takeout|coffee|food/],
  ['transportation', /gas|fuel|transport|ride|uber|car\b/],
  ['housing', /rent|housing|mortgage/],
  ['utilities', /utilit|electric|internet|power|phone bill/],
  ['shopping', /shopping|shop\b|clothes|online/],
  ['entertainment', /entertainment|movie|concert|fun/],
  ['health', /health|pharmacy|medical|doctor/],
  ['travel', /travel|flight|hotel|trip/],
]

export function answerQuestion(question: string, user: User, data: UserData, budgets: BudgetStatus[], now = new Date()): string {
  const q = question.toLowerCase()
  const last30 = dayWindow(30, now)
  const prev30 = dayWindow(30, now, 30)
  const period = `${formatDate(last30.from, 'short')} – ${formatDate(last30.to, 'short')}`
  const tx30 = data.transactions.filter((t) => inRange(t, last30.from, last30.to))

  if (data.accounts.length === 0) {
    return "I don't see any linked accounts yet. Link an account from the Accounts page and I can answer questions about your spending, income, and budgets."
  }

  // Balances, debt and investments: only totals by account type, never account names or numbers (contract §6.1).
  const b = balances(data.accounts)
  if (/credit card|card balance|\bdebt\b|\bowe\b/.test(q)) {
    return b.debtCents > 0
      ? `You owe ${money(b.debtCents)} on your credit cards. Paying the full statement balance each month avoids interest.`
      : "You don't owe anything on credit cards right now."
  }

  if (/invest|portfolio|stocks?\b|bonds?\b|brokerage/.test(q)) {
    const inv = computeInvestments(data, now)
    if (inv.totalValueCents === 0) return "I don't see any investment accounts. Link a brokerage or retirement account to see your mix here."
    const mix = inv.allocation.map((a) => `${formatPercent(a.ratio)} ${a.assetClass}`).join(', ')
    return `Your investments are worth ${money(inv.totalValueCents)}: ${mix}. This is a snapshot, not a forecast of future returns.`
  }

  if (/balance|\bcash\b|checking|savings? account|in (my )?savings|how much (money )?(is|do i have)|money do i have/.test(q)) {
    const byType = (type: string) => data.accounts.filter((a) => a.type === type).reduce((s, a) => s + a.currentBalanceCents, 0)
    const count = `${data.accounts.length} linked account${data.accounts.length === 1 ? '' : 's'}`
    return (
      `You have ${money(b.cashCents)} in cash: ${money(byType('checking'))} in checking and ${money(byType('savings'))} in savings (across ${count}). ` +
      `With ${money(b.investmentsCents)} in investments and ${money(b.debtCents)} owed on credit cards, your net worth is ${money(b.netWorthCents)}.`
    )
  }

  if (/net ?worth|how much .*(have|own)|worth/.test(q)) {
    const b = balances(data.accounts)
    return `Your net worth is ${money(b.netWorthCents)}: ${money(b.cashCents)} in cash, plus ${money(b.investmentsCents)} in investments, minus ${money(b.debtCents)} owed on credit cards.`
  }

  if (/budget/.test(q)) {
    if (!budgets.length) return "You haven't set any budgets yet. Create one on the Budgets page and I'll warn you when you reach 95% of it."
    const lines = budgets.map(
      (s) => `• ${capitalize(LABEL[s.category])}: ${money(s.spentCents)} of ${money(s.limitCents)} (${formatPercentUsed(s.ratio)})${s.level === 'exceeded' ? ', over budget' : s.level === 'warning' ? ', close to the limit' : ''}`,
    )
    return `Here's where your budgets stand this month:\n${lines.join('\n')}`
  }

  if (/(income|earn|paycheck|salary|paid)/.test(q)) {
    const inc = sumIncome(tx30)
    return `You received ${money(inc)} in income in the last 30 days (${period}). That includes paychecks and interest; transfers between your own accounts aren't counted.`
  }

  if (/sav(e|ing)/.test(q)) {
    const inc = sumIncome(tx30)
    const spend = sumSpending(tx30)
    const rate = inc > 0 ? (inc - spend) / inc : 0
    return `In the last 30 days you earned ${money(inc)} and spent ${money(spend)}, so you kept about ${formatPercent(Math.max(0, rate))} of your income.`
  }

  if (/(unusual|anomal|weird|spike|odd|strange)/.test(q)) {
    const big = tx30.filter(isSpending).sort((a, b) => a.amountCents - b.amountCents)[0]
    const changes = (Object.keys(LABEL) as CategoryId[])
      .map((c) => {
        const r = sumSpending(tx30.filter((t) => t.category === c))
        const p = sumSpending(data.transactions.filter((t) => t.category === c && inRange(t, prev30.from, prev30.to)))
        return { c, r, p, delta: r - p }
      })
      .filter((x) => x.p > 0)
      .sort((a, b) => b.delta - a.delta)[0]
    const parts = []
    if (big) parts.push(`Your largest purchase in the last 30 days was ${money(-big.amountCents)} at ${big.merchantName ?? big.description} on ${formatDate(big.date)}.`)
    if (changes && changes.delta > 0)
      parts.push(`The biggest increase was ${LABEL[changes.c]}: ${money(changes.r)} vs. ${money(changes.p)} in the 30 days before (up ${formatPercent(changes.delta / changes.p)}).`)
    return parts.length ? parts.join(' ') : 'Nothing stands out. Your spending in the last 30 days looks similar to the month before.'
  }

  if (/(most|biggest|largest|top|where).*(spend|money|categor|expense|go)/.test(q)) {
    const cats = spendingByCategory(tx30)
    const total = cats.reduce((s, c) => s + c.amountCents, 0)
    const top3 = cats.slice(0, 3).map((c) => `${LABEL[c.category]} (${money(c.amountCents)}, ${formatPercent(c.amountCents / total)})`)
    return `In the last 30 days (${period}) you spent ${money(total)}. Your top categories were ${top3.join(', ')}.`
  }

  const category = CATEGORY_KEYWORDS.find(([, re]) => re.test(q))?.[0]

  // The AI never sees raw transaction lists (contract §6.1), only the largest recent purchases. So it says so and
  // points to the Transactions page instead of pretending to list them.
  if (!category && /(recent|latest|last|previous|past|newest)\b.*\b(transactions?|purchases?|charges?|payments?)|\btransactions?\b/.test(q)) {
    const largest = tx30
      .filter(isSpending)
      .sort((a, b) => a.amountCents - b.amountCents)
      .slice(0, 5)
      .map((t) => `• ${money(-t.amountCents)} at ${t.merchantName ?? t.description} on ${formatDate(t.date, 'short')}`)
    return (
      "I only see summaries of your accounts, not the full list of transactions. Open the Transactions page to see every one, newest first." +
      (largest.length ? `\nYour largest purchases in the last 30 days were:\n${largest.join('\n')}` : '')
    )
  }

  if (category) {
    const r = sumSpending(tx30.filter((t) => t.category === category))
    const p = sumSpending(data.transactions.filter((t) => t.category === category && inRange(t, prev30.from, prev30.to)))
    let text = `You spent ${money(r)} on ${LABEL[category]} in the last 30 days (${period})`
    text += p > 0 ? `, compared with ${money(p)} in the 30 days before (${r >= p ? 'up' : 'down'} ${formatPercent(Math.abs(r - p) / p)}).` : '.'
    if (category === 'subscriptions') {
      const merchants = [...new Set(tx30.filter((t) => t.category === 'subscriptions').map((t) => t.merchantName ?? t.description))]
      if (merchants.length) text += ` Active subscriptions: ${merchants.join(', ')}.`
    }
    return text
  }

  if (/(how much|what).*\b(spen[dt]|spending)\b/.test(q)) {
    const r = sumSpending(tx30)
    const p = sumSpending(data.transactions.filter((t) => inRange(t, prev30.from, prev30.to)))
    let text = `You spent ${money(r)} in the last 30 days (${period})`
    text += p > 0 ? `, compared with ${money(p)} in the 30 days before (${r >= p ? 'up' : 'down'} ${formatPercent(Math.abs(r - p) / p)}).` : '.'
    return text
  }

  const firstName = user.displayName.split(' ')[0] ?? 'there'
  return (
    `Hi ${firstName}! I can answer questions about your linked accounts, for example:\n` +
    '• "What are my balances?"\n' +
    '• "How much did I spend on dining this month?"\n' +
    '• "Where does most of my money go?"\n' +
    '• "Did anything unusual happen recently?"\n' +
    '• "How are my budgets doing?"\n' +
    "I only use your own account data and can't move money or give licensed financial advice."
  )
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** Simulated model latency. */
export function llmLatencyMs(): number {
  return 900 + Math.floor(Math.random() * 900)
}

