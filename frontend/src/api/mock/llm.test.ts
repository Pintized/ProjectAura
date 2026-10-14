import { describe, expect, it } from 'vitest'
import type { BudgetStatus, User } from '@/api/schemas'
import { daysLeftInMonth, daysLeftLabel } from '@/features/budgets/budgetForm'
import { userData } from './compute'
import { DEMO_EMAIL, getDb, toPublicUser } from './db'
import { budgetTip, generatePlan } from './llm'

/** The seeded demo user (goals: emergency fund, reduce spending, invest more; income $5,200) and their data. */
async function demo() {
  const db = await getDb()
  const record = db.users.find((u) => u.email === DEMO_EMAIL)
  if (!record) throw new Error('demo user missing from the seed')
  return { user: toPublicUser(record), data: userData(db, record.id) }
}

function budget(overrides: Partial<BudgetStatus>): BudgetStatus {
  return {
    id: 'bud_test',
    category: 'dining',
    limitCents: 25_000,
    month: '2026-10',
    spentCents: 24_000,
    ratio: 0.96,
    level: 'warning',
    recommendation: null,
    createdAt: '2026-10-01T00:00:00Z',
    ...overrides,
  }
}

describe('budgetTip day counts (UC-BUD-01 step 4)', () => {
  // Noon local time, so the date can't slip a day in any timezone.
  const cases = [
    { now: new Date(2026, 9, 31, 12), phrase: 'on the last day of the month' },
    { now: new Date(2026, 9, 30, 12), phrase: 'with 1 day left this month' },
    { now: new Date(2026, 9, 7, 12), phrase: 'with 24 days left this month' },
  ]

  for (const { now, phrase } of cases) {
    it(`words "${phrase}" the way the budget card does`, async () => {
      const { data } = await demo()
      // The card shows daysLeftLabel right above the tip, so the two must agree.
      const label = daysLeftLabel(daysLeftInMonth('2026-10', now)).toLowerCase()

      for (const status of [budget({}), budget({ spentCents: 30_000, ratio: 1.2, level: 'exceeded' })]) {
        const { text } = budgetTip(status, data, now)
        expect(text).toContain(` budget ${phrase}. `)
        expect(text.toLowerCase()).toContain(label)
        expect(text).not.toMatch(/\b[01] days\b/)
      }
    })
  }
})

describe('generatePlan uses profile answers only when allowed (Scope FR19, FR-LLM-001)', () => {
  const areas = (user: User, data: Awaited<ReturnType<typeof demo>>['data'], useProfile: boolean) =>
    generatePlan(user, data, useProfile).steps.map((step) => step.area)

  it('puts the steps that serve the user’s goals first', async () => {
    const { user, data } = await demo()
    const defaultOrder = areas(user, data, true)
    expect(defaultOrder).toContain('debt')
    expect(defaultOrder.at(-1)).toBe('debt') // no debt goal: the default order ends with the debt step

    const debtFirst = areas({ ...user, goals: ['pay_off_debt'] }, data, true)
    expect(debtFirst[0]).toBe('debt')
    // Every other step keeps its place relative to the rest.
    expect(debtFirst.slice(1)).toEqual(defaultOrder.filter((area) => area !== 'debt'))

    // Goals are saved unranked, so between two goal steps the default order decides.
    expect(defaultOrder[0]).toBe('savings')
    expect(areas({ ...user, goals: ['pay_off_debt', 'emergency_fund'] }, data, true).slice(0, 2)).toEqual(['savings', 'debt'])
  })

  it('ignores goals while “Use my profile in AI answers” is off', async () => {
    const { user, data } = await demo()
    const off = areas({ ...user, goals: ['pay_off_debt'] }, data, false)
    expect(off[0]).not.toBe('debt')
    expect(off.at(-1)).toBe('debt')
  })

  it('numbers the reordered steps 1..n', async () => {
    const { user, data } = await demo()
    const plan = generatePlan({ ...user, goals: ['pay_off_debt'] }, data, true)
    expect(plan.steps.map((step) => step.priority)).toEqual(plan.steps.map((_, i) => i + 1))
  })

  it('prefers the self-reported monthly income over deposits, and says so', async () => {
    const { user, data } = await demo()

    const reported = generatePlan({ ...user, monthlyIncomeCents: 520_000 }, data, true)
    expect(reported.summary).toMatch(/^You told us you take home about \$5,200 a month, so this plan uses that instead of your deposits\./)
    expect(reported.summary).toMatch(/based on your recent activity and the income you entered, not guarantees\.$/)

    // The figure drives the plan, not just the wording: the health label follows the reported income.
    expect(generatePlan({ ...user, monthlyIncomeCents: 10_000_000 }, data, true).healthLabel).toBe('strong')
    expect(generatePlan({ ...user, monthlyIncomeCents: 0 }, data, true).healthLabel).toBe('needs_attention')
  })

  it('estimates income from deposits when none was entered or the profile is off', async () => {
    const { user, data } = await demo()
    for (const plan of [generatePlan({ ...user, monthlyIncomeCents: null }, data, true), generatePlan({ ...user, monthlyIncomeCents: 10_000_000 }, data, false)]) {
      expect(plan.summary).toMatch(/^Over the last 90 days you brought in about \$[\d,]+ a month/)
      expect(plan.summary).not.toMatch(/told us|income you entered/)
    }
    const off = generatePlan({ ...user, monthlyIncomeCents: 10_000_000 }, data, false)
    const unset = generatePlan({ ...user, monthlyIncomeCents: null }, data, true)
    expect(off.healthLabel).toBe(unset.healthLabel)
    expect(off.investmentComment.riskTolerance).toBeNull()
  })
})
