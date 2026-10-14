/**
 * Fabricated financial data generator (BR-001 / NFR-PRIV-001: fake data only).
 *
 * Institution names match Plaid Sandbox's fictional banks, so the demo feels like the real
 * Plaid flow. Every merchant, employer, and fund name is invented. Data is deterministic per
 * (user, institution), so reloads and tests see the same numbers, and it is generated
 * relative to "today", so the dashboard always looks current.
 */
import type { Account, AccountType, AssetClass, CategoryId, Holding, Transaction } from '../schemas'
import type { MockInstitution } from './institutions'
import { addDays, daysInMonth, startOfDay, toDateOnly } from './dates'
import { type Rng, between, chance, hashString, intBetween, mulberry32, pick } from './prng'

export { MOCK_INSTITUTIONS, SANDBOX_PASSWORD, SANDBOX_USERNAME } from './institutions'

export interface GeneratedInstitutionData {
  accounts: Account[]
  transactions: Transaction[]
  holdings: Holding[]
  performance: Array<{ date: string; valueCents: number }>
}

const HISTORY_DAYS = 180
const ACCOUNT_NAMES: Record<AccountType, string> = {
  checking: 'Everyday Checking',
  savings: 'High-Yield Savings',
  credit: 'Rewards Credit Card',
  investment: 'Brokerage Account',
}

interface DraftTxn {
  accountId: string
  date: Date
  description: string
  merchantName: string | null
  amountCents: number
  category: CategoryId
}

const dollars = (n: number) => Math.round(n * 100)

export function generateInstitutionData(
  userId: string,
  institution: MockInstitution,
  now: Date = new Date(),
): GeneratedInstitutionData {
  const rng = mulberry32(hashString(`${userId}:${institution.id}`))
  const today = startOfDay(now)
  const syncedAt = now.toISOString()

  const accounts: Account[] = institution.products.map((type) => ({
    id: `acc_${hashString(`${userId}:${institution.id}:${type}`).toString(36)}`,
    institutionId: institution.id,
    institutionName: institution.name,
    name: ACCOUNT_NAMES[type],
    mask: String(intBetween(rng, 1000, 9999)),
    type,
    currentBalanceCents: 0,
    availableBalanceCents: null,
    currency: 'USD',
    status: 'ok',
    lastSyncedAt: syncedAt,
  }))
  const byType = (type: AccountType) => accounts.find((a) => a.type === type)
  const checking = byType('checking')
  const savings = byType('savings')
  const credit = byType('credit')
  const investment = byType('investment')

  const drafts: DraftTxn[] = []
  const add = (account: Account | undefined, date: Date, description: string, merchant: string | null, amount: number, category: CategoryId) => {
    if (!account || date > today) return
    drafts.push({ accountId: account.id, date, description, merchantName: merchant, amountCents: amount, category })
  }
  // Card-style spending goes to the credit card when there is one, else checking.
  const cardAccount = credit ?? checking

  if (checking || credit) {
    const paydayOffset = intBetween(rng, 0, 13)
    const rent = dollars(pick(rng, [1295, 1450, 1525]))
    const pay = dollars(pick(rng, [2280, 2450, 2615]))
    let cardSpendThisMonth = 0
    let cardSpendLastMonth = 0

    for (let d = HISTORY_DAYS; d >= 0; d--) {
      const date = addDays(today, -d)
      const dom = date.getDate()
      const isFirstOfMonth = dom === 1
      if (isFirstOfMonth) {
        cardSpendLastMonth = cardSpendThisMonth
        cardSpendThisMonth = 0
      }
      const cardAdd = (desc: string, merchant: string, amount: number, category: CategoryId) => {
        add(cardAccount, date, desc, merchant, amount, category)
        if (cardAccount === credit) cardSpendThisMonth += -amount
      }

      // Income: biweekly paycheck.
      if ((d + paydayOffset) % 14 === 0) add(checking, date, 'Payroll deposit — Northwind Logistics', 'Northwind Logistics', pay, 'income')
      // Fixed monthly bills.
      if (dom === 1) add(checking, date, 'Rent — Maple Court Apartments', 'Maple Court Apartments', -rent, 'housing')
      if (dom === 6) add(checking, date, 'City Power & Light', 'City Power & Light', -dollars(between(rng, 72, 138)), 'utilities')
      if (dom === 12) add(checking, date, 'Riverstone Internet', 'Riverstone Internet', -dollars(64.99), 'utilities')
      if (dom === 18) add(checking, date, 'Lumen Mobile', 'Lumen Mobile', -dollars(45), 'utilities')
      // Subscriptions. Two started recently, so "subscriptions grew" is a real, detectable pattern.
      if (dom === 3) cardAdd('Streamflix', 'Streamflix', -dollars(15.99), 'subscriptions')
      if (dom === 9) cardAdd('Tunebox Premium', 'Tunebox', -dollars(10.99), 'subscriptions')
      if (dom === 15) cardAdd('CloudVault Storage', 'CloudVault', -dollars(2.99), 'subscriptions')
      if (dom === 20 && d <= 75) cardAdd('FitLoop Gym Membership', 'FitLoop Gym', -dollars(39), 'subscriptions')
      if (dom === 23 && d <= 45) cardAdd('NewsDaily Digital', 'NewsDaily', -dollars(8.99), 'subscriptions')
      // Savings transfer and interest.
      if (dom === 2 && savings) {
        add(checking, date, `Transfer to Savings ••${savings.mask}`, null, -dollars(300), 'transfer')
        add(savings, date, checking ? `Transfer from Checking ••${checking.mask}` : 'Transfer from external account', null, dollars(300), 'transfer')
      }
      if (savings && dom === daysInMonth(date)) add(savings, date, 'Interest payment', null, dollars(between(rng, 18, 26)), 'income')
      // Credit card payment from checking for last month's statement.
      if (dom === 25 && credit && cardSpendLastMonth > 0) {
        add(checking, date, `Payment to card ••${credit.mask}`, null, -cardSpendLastMonth, 'transfer')
        add(credit, date, 'Payment received — thank you', null, cardSpendLastMonth, 'transfer')
      }

      // Variable spending.
      if (chance(rng, 0.27)) add(checking, date, 'FreshMart', pick(rng, ['FreshMart', 'Green Basket Market', 'Corner Grocer']), -dollars(between(rng, 28, 135)), 'groceries')
      const recent = d <= 30
      if (chance(rng, recent ? 0.42 : 0.32)) {
        const merchant = pick(rng, ['Bluebird Café', 'Noodle Theory', 'Taco Republic', 'Brick Oven Pizza', 'Sunrise Diner'])
        cardAdd(merchant, merchant, -dollars(between(rng, 8, 58)), 'dining')
      }
      if (chance(rng, 0.11)) add(checking, date, 'QuickFuel', 'QuickFuel', -dollars(between(rng, 31, 58)), 'transportation')
      if (chance(rng, 0.06)) cardAdd('RideNow trip', 'RideNow', -dollars(between(rng, 9, 31)), 'transportation')
      if (chance(rng, 0.11)) {
        const merchant = pick(rng, ['Shopwise Online', 'Urban Threads', 'Gadget Garage', 'Home & Hearth'])
        cardAdd(merchant, merchant, -dollars(between(rng, 14, 165)), 'shopping')
      }
      if (chance(rng, 0.05)) {
        const merchant = pick(rng, ['Cineplex 8', 'Arcade Alley', 'Riverside Concert Hall'])
        cardAdd(merchant, merchant, -dollars(between(rng, 12, 68)), 'entertainment')
      }
      if (chance(rng, 0.03)) add(checking, date, 'Wellness Pharmacy', 'Wellness Pharmacy', -dollars(between(rng, 9, 85)), 'health')
      // One trip about 100 days ago.
      if (d === 104) cardAdd('SkyHop Airlines', 'SkyHop Airlines', -dollars(428.6), 'travel')
      if (d === 98) cardAdd('Harborview Hotel', 'Harborview Hotel', -dollars(312.4), 'travel')
    }
  }

  // Savings-only institutions still get deposits and interest.
  if (savings && !checking) {
    for (let d = HISTORY_DAYS; d >= 0; d--) {
      const date = addDays(today, -d)
      if (date.getDate() === 2) add(savings, date, 'Transfer from external account', null, dollars(250), 'transfer')
      if (date.getDate() === daysInMonth(date)) add(savings, date, 'Interest payment', null, dollars(between(rng, 12, 20)), 'income')
    }
  }

  // Current balances. History is derived backward from these by the summary computation.
  if (checking) checking.currentBalanceCents = dollars(between(rng, 2400, 4200))
  if (savings) savings.currentBalanceCents = dollars(between(rng, 6200, 11800))
  if (credit) credit.currentBalanceCents = dollars(between(rng, 280, 1150)) // amount owed

  const todayStr = toDateOnly(today)
  const transactions: Transaction[] = drafts
    .sort((a, b) => a.date.getTime() - b.date.getTime())
    .map((t, i) => {
      const date = toDateOnly(t.date)
      const daysAgo = Math.round((today.getTime() - startOfDay(t.date).getTime()) / 86_400_000)
      return {
        id: `txn_${hashString(`${t.accountId}:${i}`).toString(36)}${i.toString(36)}`,
        accountId: t.accountId,
        date,
        description: t.description,
        merchantName: t.merchantName,
        amountCents: t.amountCents,
        category: t.category,
        categorySource: 'auto' as const,
        pending: daysAgo <= 1 && date <= todayStr && t.amountCents < 0 && chance(rng, 0.5),
      }
    })

  // Available balances.
  if (checking) {
    const pendingOut = transactions
      .filter((t) => t.accountId === checking.id && t.pending)
      .reduce((s, t) => s + t.amountCents, 0)
    checking.availableBalanceCents = checking.currentBalanceCents + pendingOut
  }
  if (savings) savings.availableBalanceCents = savings.currentBalanceCents
  if (credit) credit.availableBalanceCents = dollars(5000) - credit.currentBalanceCents

  // Investments: fabricated funds (no real securities).
  const holdings: Holding[] = []
  let performance: Array<{ date: string; valueCents: number }> = []
  if (investment) {
    const funds: Array<{ symbol: string; name: string; assetClass: AssetClass; qty: number; price: number }> = [
      { symbol: 'ATMX', name: 'Aura Total Market Index Fund', assetClass: 'stocks', qty: between(rng, 38, 52), price: 268.4 },
      { symbol: 'AINT', name: 'Aura International Equity Fund', assetClass: 'stocks', qty: between(rng, 50, 75), price: 61.25 },
      { symbol: 'ABND', name: 'Aura Aggregate Bond Fund', assetClass: 'bonds', qty: between(rng, 70, 110), price: 72.1 },
      { symbol: 'CASH', name: 'Cash sweep', assetClass: 'cash', qty: between(rng, 900, 1800), price: 1 },
    ]
    for (const f of funds) {
      const qty = f.assetClass === 'cash' ? Math.round(f.qty * 100) / 100 : Math.round(f.qty * 1000) / 1000
      const priceCents = dollars(f.price)
      const valueCents = Math.round(qty * priceCents)
      holdings.push({
        id: `hold_${hashString(`${investment.id}:${f.symbol}`).toString(36)}`,
        accountId: investment.id,
        symbol: f.symbol,
        name: f.name,
        assetClass: f.assetClass,
        quantity: qty,
        priceCents,
        valueCents,
        costBasisCents: f.assetClass === 'cash' ? null : Math.round(valueCents * between(rng, 0.82, 0.96)),
      })
    }
    investment.currentBalanceCents = holdings.reduce((s, h) => s + h.valueCents, 0)
    performance = generatePerformance(rng, investment.currentBalanceCents, today)
  }

  return { accounts, transactions, holdings, performance }
}

/** 26 weekly points ending at `endValue`: a gentle upward random walk generated backward. */
function generatePerformance(rng: Rng, endValueCents: number, today: Date) {
  const points: Array<{ date: string; valueCents: number }> = []
  let value = endValueCents
  for (let w = 0; w < 26; w++) {
    points.push({ date: toDateOnly(addDays(today, -7 * w)), valueCents: Math.round(value) })
    const weeklyReturn = 0.0015 + (rng() - 0.5) * 0.035
    value = value / (1 + weeklyReturn)
  }
  return points.reverse()
}
