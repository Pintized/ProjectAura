/**
 * Contract tests for the mock backend: every response must satisfy the zod contract the
 * frontend validates against, and the SRS behaviors (FR-BUD-003, UC-LLM-01 alt 3a,
 * NFR-REL-001) must hold. The real backend should pass equivalent tests.
 */
import { describe, expect, it } from 'vitest'
import { accountsApi } from '../accounts'
import { assistantApi } from '../assistant'
import { authApi } from '../auth'
import { budgetsApi } from '../budgets'
import { ApiError } from '../http'
import { insightsApi } from '../insights'
import { profileApi } from '../profile'
import { SUMMARY_RANGES } from '../schemas'
import { summaryApi } from '../summary'
import { transactionsApi } from '../transactions'
import { signInAsDemo, signInAsNewUser } from '@/test/utils'
import { setFaults } from './faults'
import { MOCK_INSTITUTIONS } from './seed'

const fails = async (p: Promise<unknown>) => (await p.then(() => null).catch((e: unknown) => e)) as ApiError

describe('auth', () => {
  it('requires a session', async () => {
    expect((await fails(authApi.me())).status).toBe(401)
  })
  it('rejects bad credentials without revealing which part was wrong', async () => {
    const wrongPassword = await fails(authApi.login({ email: 'demo@auraeconomics.test', password: 'wrong-password-1' }))
    const unknownEmail = await fails(authApi.login({ email: 'nobody@example.test', password: 'wrong-password-1' }))
    // Same status, code and message either way, so attackers can't tell which emails exist.
    for (const err of [wrongPassword, unknownEmail]) expect(err).toMatchObject({ status: 401, code: 'invalid_credentials', message: 'Email or password is incorrect.' })
  })
  it('registers, rejects duplicate emails, and never returns password material', async () => {
    const user = await signInAsNewUser()
    expect(user).not.toHaveProperty('passwordHash')
    expect(user.onboardingComplete).toBe(false)
    await authApi.logout()
    const err = await fails(signInAsNewUser())
    expect(err).toMatchObject({ status: 409, fieldErrors: { email: [expect.any(String)] } })
  })
})

describe('demo data contract', () => {
  it('returns schema-valid data for every read endpoint', async () => {
    await signInAsDemo()
    const accounts = await accountsApi.list()
    expect(accounts.items.length).toBeGreaterThanOrEqual(4)
    expect(accounts.items.every((a) => /^[A-Za-z0-9]{2,4}$/.test(a.mask))).toBe(true) // only masks, never full numbers
    for (const range of SUMMARY_RANGES) {
      const s = await summaryApi.get(range)
      expect(s.netWorthHistory).toHaveLength(26)
      expect(s.cashflow).toHaveLength(6)
    }
    expect((await summaryApi.investments()).allocation.reduce((s, a) => s + a.ratio, 0)).toBeCloseTo(1)
    expect((await transactionsApi.list({ pageSize: 10 })).items).toHaveLength(10)
    expect(await profileApi.preferences()).toMatchObject({ budgetAlertsEnabled: true })
    const budgets = await budgetsApi.list()
    expect(budgets.items.map((b) => b.level)).toContain('warning') // seeded to demo UC-BUD-01
  })
})

describe('UC-BUD-01 / FR-BUD-003', () => {
  it('rejects a zero or negative budget and creates no partial record', async () => {
    await signInAsDemo()
    const before = (await budgetsApi.list()).items.length
    for (const limitCents of [0, -500]) {
      const err = await fails(budgetsApi.create({ category: 'travel', limitCents }))
      expect(err).toMatchObject({ status: 422, code: 'validation_error' })
      expect(err.fieldErrors?.limitCents?.length).toBeGreaterThan(0)
    }
    expect((await budgetsApi.list()).items).toHaveLength(before)
  })
  it('flags warning at ≥95% and attaches an AI recommendation with a disclaimer', async () => {
    await signInAsDemo()
    const warning = (await budgetsApi.list()).items.find((b) => b.level === 'warning')!
    expect(warning.ratio).toBeGreaterThanOrEqual(0.95)
    expect(warning.recommendation?.disclaimer).toMatch(/not licensed financial advice/)
  })
})

describe('linking (UC-DASH-01)', () => {
  it('links a sandbox institution and rejects linking it twice', async () => {
    await signInAsNewUser()
    const inst = MOCK_INSTITUTIONS[1]!
    const { accounts } = await accountsApi.exchange({ publicToken: 'public-sandbox-abc', institutionId: inst.id, institutionName: inst.name })
    expect(accounts.map((a) => a.type)).toEqual(inst.products)
    const err = await fails(accountsApi.exchange({ publicToken: 'public-sandbox-abc', institutionId: inst.id, institutionName: inst.name }))
    expect(err.code).toBe('already_linked')
  })
  it('keeps last-known-good data and marks it stale when the aggregator is down (NFR-REL-001)', async () => {
    await signInAsDemo()
    const before = await accountsApi.list()
    setFaults({ aggregatorDown: true })
    expect((await fails(accountsApi.refresh())).code).toBe('aggregator_unavailable')
    const after = await accountsApi.list()
    expect(after.items.every((a) => a.status === 'stale')).toBe(true)
    expect(after.items.map((a) => [a.currentBalanceCents, a.lastSyncedAt])).toEqual(before.items.map((a) => [a.currentBalanceCents, a.lastSyncedAt]))
    expect((await summaryApi.get()).stale).toBe(true)
  })
})

describe('AI (UC-LLM-01, G-02)', () => {
  it('answers with figures from the data and preserves history', async () => {
    await signInAsDemo()
    const { reply } = await assistantApi.send({ content: 'How much did I spend on dining?' })
    expect(reply.content).toMatch(/\$\d/)
    expect(reply.disclaimer).toBeTruthy()
    expect((await assistantApi.history()).items).toHaveLength(2)
  })
  it('fails gracefully and keeps history intact when the LLM is down (alt flow 3a)', async () => {
    await signInAsDemo()
    await assistantApi.send({ content: 'net worth?' })
    setFaults({ llmUnavailable: true })
    expect((await fails(assistantApi.send({ content: 'again?' }))).code).toBe('llm_unavailable')
    expect((await assistantApi.history()).items).toHaveLength(2)
  })
  it('generates a plan with a savings goal, a spending adjustment, and an investment comment (SC-03)', async () => {
    await signInAsDemo()
    expect((await fails(insightsApi.getPlan())).status).toBe(404)
    const plan = await insightsApi.generatePlan()
    expect(plan.savingsGoal.targetCents).toBeGreaterThan(0)
    expect(plan.spendingAdjustment.suggestedMonthlyCents).toBeLessThanOrEqual(plan.spendingAdjustment.currentMonthlyCents)
    expect(plan.investmentComment.text.length).toBeGreaterThan(20)
    expect(plan.steps.map((s) => s.priority)).toEqual(plan.steps.map((_, i) => i + 1))
    expect(plan.disclaimer).toMatch(/not licensed financial advice/)
    expect((await insightsApi.getPlan()).id).toBe(plan.id)
  })
})

describe('account deletion (DATA-USER)', () => {
  it('deletes the user and all their data, then ends the session', async () => {
    await signInAsDemo()
    await profileApi.deleteAccount()
    expect((await fails(authApi.me())).status).toBe(401)
    expect((await fails(signInAsDemo())).status).toBe(401)
  })
})
