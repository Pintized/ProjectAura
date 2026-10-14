/**
 * MSW request handlers: an in-browser implementation of the contract in docs/API_CONTRACT.md.
 * The frontend calls these through exactly the same fetch code it will use against FastAPI,
 * so moving to the real backend is a config switch, and these handlers double as an
 * executable spec for the backend team.
 */
import { delay, http, HttpResponse, type JsonBodyType } from 'msw'
import { z } from 'zod'
import { MOCK_BASE_PATH } from '../config'
import {
  CreateBudgetInputSchema,
  ExchangeInputSchema,
  LoginInputSchema,
  RegisterInputSchema,
  SUMMARY_RANGES,
  SendMessageInputSchema,
  type SummaryRange,
  UpdateBudgetInputSchema,
  UpdatePreferencesInputSchema,
  UpdateProfileInputSchema,
  UpdateTransactionInputSchema,
} from '../schemas'
import type { ChatMessage, TransactionQuery } from '../schemas'
import { budgetStatus, computeInvestments, computeSummary, userData } from './compute'
import {
  DEFAULT_PREFERENCES,
  type MockDb,
  type UserRecord,
  commit,
  getDb,
  hashPassword,
  linkInstitution,
  newId,
  sessionUser,
  toPublicUser,
} from './db'
import { getFaults } from './faults'
import { answerQuestion, budgetTip, generatePlan, llmLatencyMs } from './llm'
import { MOCK_INSTITUTIONS } from './seed'
import { AI_DISCLAIMER } from '@/lib/constants'

const IS_TEST = import.meta.env.MODE === 'test'
/** Match any origin so this works in the browser (same-origin) and in Node tests. */
const api = (path: string) => `*${MOCK_BASE_PATH}${path}`

async function latency(extraMs = 0) {
  if (IS_TEST) return
  const base = getFaults().slowNetwork ? 2000 + Math.random() * 1500 : 150 + Math.random() * 300
  await delay(base + extraMs)
}

function fail(status: number, code: string, message: string, fieldErrors?: Record<string, string[]>) {
  return HttpResponse.json({ error: { code, message, ...(fieldErrors ? { fieldErrors } : {}) } }, { status })
}
const noContent = () => new HttpResponse(null, { status: 204 })
const ok = (body: JsonBodyType, status = 200) => HttpResponse.json(body, { status })

function validationError(error: z.ZodError) {
  const { fieldErrors } = z.flattenError(error)
  return fail(422, 'validation_error', 'Please fix the highlighted fields.', fieldErrors as Record<string, string[]>)
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json()
  } catch {
    return undefined
  }
}

type Authed = (ctx: { db: MockDb; user: UserRecord; request: Request; params: Record<string, string | readonly string[] | undefined> }) => Promise<Response> | Response

/** Wrap a handler that requires a session: 401 unauthorized otherwise. */
function authed(handler: Authed) {
  return async ({ request, params }: { request: Request; params: Record<string, string | readonly string[] | undefined> }) => {
    await latency()
    const db = await getDb()
    const user = sessionUser(db)
    if (!user) return fail(401, 'unauthorized', 'Please sign in to continue.')
    return handler({ db, user, request, params })
  }
}

const currentMonth = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`

function budgetsFor(db: MockDb, user: UserRecord, month: string) {
  const data = userData(db, user.id)
  const llmUp = !getFaults().llmUnavailable
  return db.budgets
    .filter((b) => b.userId === user.id)
    .map((b) => {
      const status = budgetStatus(b, data, month)
      return status.level !== 'ok' && llmUp ? { ...status, recommendation: budgetTip(status, data) } : status
    })
}

export const handlers = [
  /* ---------------------------------------------------------------- auth */
  http.post(api('/auth/register'), async ({ request }) => {
    await latency()
    const parsed = RegisterInputSchema.safeParse(await readJson(request))
    if (!parsed.success) return validationError(parsed.error)
    const db = await getDb()
    const email = parsed.data.email.toLowerCase()
    if (db.users.some((u) => u.email.toLowerCase() === email)) {
      return fail(409, 'email_taken', 'An account with this email already exists.', {
        email: ['An account with this email already exists.'],
      })
    }
    const salt = newId('salt')
    const user: UserRecord = {
      id: newId('usr'),
      email,
      displayName: parsed.data.displayName,
      createdAt: new Date().toISOString(),
      onboardingComplete: false,
      riskTolerance: null,
      goals: [],
      monthlyIncomeCents: null,
      salt,
      passwordHash: await hashPassword(parsed.data.password, salt),
    }
    db.users.push(user)
    db.preferences[user.id] = { ...DEFAULT_PREFERENCES }
    db.sessionUserId = user.id
    commit(db)
    return ok(toPublicUser(user), 201)
  }),

  http.post(api('/auth/login'), async ({ request }) => {
    await latency()
    const parsed = LoginInputSchema.safeParse(await readJson(request))
    if (!parsed.success) return validationError(parsed.error)
    const db = await getDb()
    const user = db.users.find((u) => u.email.toLowerCase() === parsed.data.email.toLowerCase())
    // Same message for unknown email and wrong password, so accounts can't be enumerated.
    if (!user || (await hashPassword(parsed.data.password, user.salt)) !== user.passwordHash) {
      return fail(401, 'invalid_credentials', 'Email or password is incorrect.')
    }
    db.sessionUserId = user.id
    commit(db)
    return ok(toPublicUser(user))
  }),

  http.post(api('/auth/logout'), async () => {
    await latency()
    const db = await getDb()
    db.sessionUserId = null
    commit(db)
    return noContent()
  }),

  http.get(api('/auth/me'), authed(({ user }) => ok(toPublicUser(user)))),

  /* ---------------------------------------------------------------- profile & preferences */
  http.patch(
    api('/me'),
    authed(async ({ db, user, request }) => {
      const parsed = UpdateProfileInputSchema.safeParse(await readJson(request))
      if (!parsed.success) return validationError(parsed.error)
      Object.assign(user, parsed.data)
      commit(db)
      return ok(toPublicUser(user))
    }),
  ),

  http.delete(
    api('/me'),
    authed(({ db, user }) => {
      const keep = <T extends { userId: string }>(rows: T[]) => rows.filter((r) => r.userId !== user.id)
      db.users = db.users.filter((u) => u.id !== user.id)
      db.accounts = keep(db.accounts)
      db.transactions = keep(db.transactions)
      db.holdings = keep(db.holdings)
      db.budgets = keep(db.budgets)
      db.plans = keep(db.plans)
      db.chats = keep(db.chats)
      delete db.performance[user.id]
      delete db.preferences[user.id]
      db.sessionUserId = null
      commit(db)
      return noContent()
    }),
  ),

  http.get(api('/me/preferences'), authed(({ db, user }) => ok(db.preferences[user.id] ?? DEFAULT_PREFERENCES))),

  http.patch(
    api('/me/preferences'),
    authed(async ({ db, user, request }) => {
      const parsed = UpdatePreferencesInputSchema.safeParse(await readJson(request))
      if (!parsed.success) return validationError(parsed.error)
      db.preferences[user.id] = { ...(db.preferences[user.id] ?? DEFAULT_PREFERENCES), ...parsed.data }
      commit(db)
      return ok(db.preferences[user.id]!)
    }),
  ),

  /* ---------------------------------------------------------------- accounts & linking */
  http.get(
    api('/accounts'),
    authed(({ db, user }) => ok({ items: db.accounts.filter((a) => a.userId === user.id).map(({ userId: _u, ...a }) => a) })),
  ),

  http.post(
    api('/link/token'),
    authed(() =>
      ok({
        linkToken: `link-sandbox-${newId('tok').slice(4)}`,
        expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        environment: 'sandbox',
      }),
    ),
  ),

  http.post(
    api('/link/exchange'),
    authed(async ({ db, user, request }) => {
      const parsed = ExchangeInputSchema.safeParse(await readJson(request))
      if (!parsed.success) return validationError(parsed.error)
      if (getFaults().aggregatorDown) return fail(503, 'aggregator_unavailable', "We couldn't reach the bank-data provider. Please try again in a few minutes.")
      if (!parsed.data.publicToken.startsWith('public-sandbox-')) return fail(400, 'invalid_public_token', 'The link session expired. Please try linking again.')
      if (!MOCK_INSTITUTIONS.some((i) => i.id === parsed.data.institutionId)) return fail(400, 'unknown_institution', 'That institution is not available.')
      if (db.accounts.some((a) => a.userId === user.id && a.institutionId === parsed.data.institutionId)) {
        return fail(409, 'already_linked', `${parsed.data.institutionName} is already linked.`)
      }
      const accounts = linkInstitution(db, user.id, parsed.data.institutionId)
      commit(db)
      return ok({ accounts: accounts.map(({ userId: _u, ...a }) => a) }, 201)
    }),
  ),

  http.delete(
    api('/accounts/:accountId'),
    authed(({ db, user, params }) => {
      const id = String(params.accountId)
      const account = db.accounts.find((a) => a.id === id && a.userId === user.id)
      if (!account) return fail(404, 'not_found', 'Account not found.')
      db.accounts = db.accounts.filter((a) => a.id !== id)
      db.transactions = db.transactions.filter((t) => t.accountId !== id)
      db.holdings = db.holdings.filter((h) => h.accountId !== id)
      if (account.type === 'investment' && !db.accounts.some((a) => a.userId === user.id && a.type === 'investment')) {
        delete db.performance[user.id]
      }
      commit(db)
      return noContent()
    }),
  ),

  http.post(
    api('/accounts/refresh'),
    authed(({ db, user }) => {
      const mine = db.accounts.filter((a) => a.userId === user.id)
      if (getFaults().aggregatorDown) {
        // NFR-REL-001: keep last-known-good data, mark it stale, keep the original timestamp.
        for (const a of mine) if (a.status === 'ok') a.status = 'stale'
        commit(db)
        return fail(503, 'aggregator_unavailable', "We couldn't reach your bank. Showing your last successful update.")
      }
      const now = new Date().toISOString()
      // Accounts that need relinking ('error') keep that status until the user relinks.
      for (const a of mine) {
        if (a.status === 'error') continue
        a.status = 'ok'
        a.lastSyncedAt = now
      }
      commit(db)
      return ok({ refreshedAt: now, accounts: mine.map(({ userId: _u, ...a }) => a) })
    }),
  ),

  /* ---------------------------------------------------------------- transactions */
  http.get(
    api('/transactions'),
    authed(({ db, user, request }) => {
      const sp = new URL(request.url).searchParams
      const q: TransactionQuery = {
        accountId: sp.get('accountId') ?? undefined,
        category: (sp.get('category') as TransactionQuery['category']) ?? undefined,
        search: sp.get('search')?.toLowerCase() ?? undefined,
        from: sp.get('from') ?? undefined,
        to: sp.get('to') ?? undefined,
      }
      const page = Math.max(1, Number(sp.get('page')) || 1)
      const pageSize = Math.min(100, Math.max(1, Number(sp.get('pageSize')) || 25))
      const rows = db.transactions
        .filter((t) => t.userId === user.id)
        .filter((t) => !q.accountId || t.accountId === q.accountId)
        .filter((t) => !q.category || t.category === q.category)
        .filter((t) => !q.from || t.date >= q.from)
        .filter((t) => !q.to || t.date <= q.to)
        .filter((t) => !q.search || `${t.description} ${t.merchantName ?? ''}`.toLowerCase().includes(q.search))
        .sort((a, b) => (a.date === b.date ? b.id.localeCompare(a.id) : b.date.localeCompare(a.date)))
      const items = rows.slice((page - 1) * pageSize, page * pageSize).map(({ userId: _u, ...t }) => t)
      return ok({ items, page, pageSize, total: rows.length })
    }),
  ),

  http.patch(
    api('/transactions/:id'),
    authed(async ({ db, user, request, params }) => {
      const parsed = UpdateTransactionInputSchema.safeParse(await readJson(request))
      if (!parsed.success) return validationError(parsed.error)
      const txn = db.transactions.find((t) => t.id === String(params.id) && t.userId === user.id)
      if (!txn) return fail(404, 'not_found', 'Transaction not found.')
      txn.category = parsed.data.category
      txn.categorySource = 'user'
      commit(db)
      const { userId: _u, ...out } = txn
      return ok(out)
    }),
  ),

  /* ---------------------------------------------------------------- summary & investments */
  http.get(
    api('/summary'),
    authed(({ db, user, request }) => {
      const raw = new URL(request.url).searchParams.get('range') ?? '30d'
      const range: SummaryRange = (SUMMARY_RANGES as readonly string[]).includes(raw) ? (raw as SummaryRange) : '30d'
      return ok(computeSummary(userData(db, user.id), range))
    }),
  ),

  http.get(api('/investments'), authed(({ db, user }) => ok(computeInvestments(userData(db, user.id))))),

  /* ---------------------------------------------------------------- budgets */
  http.get(
    api('/budgets'),
    authed(({ db, user, request }) => {
      const month = new URL(request.url).searchParams.get('month') ?? currentMonth()
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail(422, 'validation_error', 'Month must be YYYY-MM.', { month: ['Expected YYYY-MM'] })
      return ok({ month, items: budgetsFor(db, user, month) })
    }),
  ),

  http.post(
    api('/budgets'),
    authed(async ({ db, user, request }) => {
      // FR-BUD-003: validate BEFORE creating anything, so no partial record is ever written.
      const parsed = CreateBudgetInputSchema.safeParse(await readJson(request))
      if (!parsed.success) return validationError(parsed.error)
      if (db.budgets.some((b) => b.userId === user.id && b.category === parsed.data.category)) {
        return fail(409, 'budget_exists', 'You already have a budget for this category.', {
          category: ['You already have a budget for this category. Edit it instead.'],
        })
      }
      const record = { id: newId('bud'), userId: user.id, ...parsed.data, createdAt: new Date().toISOString() }
      db.budgets.push(record)
      commit(db)
      const month = currentMonth()
      return ok(budgetsFor(db, user, month).find((b) => b.id === record.id)!, 201)
    }),
  ),

  http.patch(
    api('/budgets/:id'),
    authed(async ({ db, user, request, params }) => {
      const parsed = UpdateBudgetInputSchema.safeParse(await readJson(request))
      if (!parsed.success) return validationError(parsed.error)
      const record = db.budgets.find((b) => b.id === String(params.id) && b.userId === user.id)
      if (!record) return fail(404, 'not_found', 'Budget not found.')
      record.limitCents = parsed.data.limitCents
      commit(db)
      return ok(budgetsFor(db, user, currentMonth()).find((b) => b.id === record.id)!)
    }),
  ),

  http.delete(
    api('/budgets/:id'),
    authed(({ db, user, params }) => {
      const before = db.budgets.length
      db.budgets = db.budgets.filter((b) => !(b.id === String(params.id) && b.userId === user.id))
      if (db.budgets.length === before) return fail(404, 'not_found', 'Budget not found.')
      commit(db)
      return noContent()
    }),
  ),

  /* ---------------------------------------------------------------- AI: plan & assistant */
  http.get(
    api('/insights/plan'),
    authed(({ db, user }) => {
      const plan = db.plans.filter((p) => p.userId === user.id).at(-1)
      if (!plan) return fail(404, 'not_found', 'No plan has been generated yet.')
      const { userId: _u, ...out } = plan
      return ok(out)
    }),
  ),

  http.post(
    api('/insights/plan'),
    authed(async ({ db, user }) => {
      if (!IS_TEST) await delay(llmLatencyMs() + 800)
      if (getFaults().llmUnavailable) return fail(503, 'llm_unavailable', 'The AI assistant is temporarily unavailable. Please try again.')
      const data = userData(db, user.id)
      if (!data.accounts.length) return fail(409, 'no_accounts', 'Link an account first so the plan has data to work from.')
      const useProfile = (db.preferences[user.id] ?? DEFAULT_PREFERENCES).aiUsesProfile
      const plan = generatePlan(toPublicUser(user), data, useProfile)
      db.plans = db.plans.filter((p) => p.userId !== user.id)
      db.plans.push({ ...plan, userId: user.id })
      commit(db)
      return ok(plan, 201)
    }),
  ),

  http.get(
    api('/assistant/messages'),
    authed(({ db, user }) => ok({ items: db.chats.filter((m) => m.userId === user.id).map(({ userId: _u, ...m }) => m) })),
  ),

  http.post(
    api('/assistant/messages'),
    authed(async ({ db, user, request }) => {
      const parsed = SendMessageInputSchema.safeParse(await readJson(request))
      if (!parsed.success) return validationError(parsed.error)
      if (!IS_TEST) await delay(llmLatencyMs())
      // UC-LLM-01 alt 3a: fail without persisting anything, so history stays intact.
      if (getFaults().llmUnavailable) return fail(503, 'llm_unavailable', 'AI assistant is temporarily unavailable.')
      const data = userData(db, user.id)
      const budgets = budgetsFor(db, user, currentMonth())
      const now = new Date()
      const userMessage: ChatMessage = { id: newId('msg'), role: 'user', content: parsed.data.content, createdAt: now.toISOString(), disclaimer: null }
      const reply: ChatMessage = {
        id: newId('msg'),
        role: 'assistant',
        content: answerQuestion(parsed.data.content, toPublicUser(user), data, budgets, now),
        createdAt: new Date(now.getTime() + 1).toISOString(),
        disclaimer: AI_DISCLAIMER,
      }
      db.chats.push({ ...userMessage, userId: user.id }, { ...reply, userId: user.id })
      commit(db)
      return ok({ userMessage, reply }, 201)
    }),
  ),

  http.delete(
    api('/assistant/messages'),
    authed(({ db, user }) => {
      db.chats = db.chats.filter((m) => m.userId !== user.id)
      commit(db)
      return noContent()
    }),
  ),
]
