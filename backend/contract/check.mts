/**
 * Contract check: drives a running backend over real HTTP and validates every response with the
 * frontend's own zod schemas (frontend/src/api/schemas.ts), exactly as the browser does.
 *
 *   python -m tests.contract_server                       (terminal 1)
 *   node --experimental-strip-types contract/check.mts    (terminal 2)
 *
 * API_BASE overrides the default http://127.0.0.1:8765/api/v1. The fault switch used in the outage
 * section only exists in tests/contract_server.py.
 */
import {
  AccountListSchema,
  ApiErrorBodySchema,
  BudgetListSchema,
  BudgetStatusSchema,
  ChatHistorySchema,
  ExchangeResultSchema,
  FinancialPlanSchema,
  InvestmentsSchema,
  LinkTokenSchema,
  PreferencesSchema,
  RefreshResultSchema,
  SendMessageResultSchema,
  SummarySchema,
  SUMMARY_RANGES,
  TransactionPageSchema,
  TransactionSchema,
  UserSchema,
} from '../../frontend/src/api/schemas.ts'

const BASE = process.env.API_BASE ?? 'http://127.0.0.1:8765/api/v1'
const ORIGIN = new URL(BASE).origin
const DISCLAIMER = 'This is an AI-generated educational summary, not licensed financial advice.'

/** Anything with a zod-style parse(); the schemas come from the frontend's own copy of zod. */
interface Schema<T> {
  parse(input: unknown): T
}

let passed = 0
const failures: string[] = []

class Browser {
  cookies = new Map<string, string>()

  async call(method: string, path: string, body?: unknown, opts: { csrf?: boolean; origin?: string; root?: boolean } = {}) {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (opts.csrf !== false) headers['X-Requested-With'] = 'aura-economics'
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (this.cookies.size) headers.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ')
    if (opts.origin) headers.Origin = opts.origin
    const res = await fetch((opts.root ? ORIGIN : BASE) + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    for (const line of res.headers.getSetCookie()) {
      const [pair = '', ...attrs] = line.split(';').map((s) => s.trim())
      const [name = '', value = ''] = pair.split('=')
      const maxAge = attrs.find((a) => a.toLowerCase().startsWith('max-age='))
      if (!value || maxAge?.endsWith('=0')) this.cookies.delete(name)
      else this.cookies.set(name, value)
    }
    const text = await res.text()
    return { status: res.status, headers: res.headers, text, json: text ? JSON.parse(text) : undefined, setCookie: res.headers.getSetCookie() }
  }
}

async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn()
    passed++
    console.log(`  ok    ${name}`)
  } catch (e) {
    const issues = (e as { issues?: unknown[] }).issues
    const msg = issues ? JSON.stringify(issues.slice(0, 3)) : e instanceof Error ? e.message : String(e)
    failures.push(`${name}: ${msg}`)
    console.log(`  FAIL  ${name}\n        ${msg}`)
  }
}

function expect(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

/** Status must match, and a 2xx body must parse with the schema (contract_mismatch otherwise). */
async function ok<T>(b: Browser, method: string, path: string, status: number, schema: Schema<T> | null, body?: unknown): Promise<T> {
  const r = await b.call(method, path, body)
  expect(r.status === status, `${method} ${path} expected ${status}, got ${r.status}: ${r.text.slice(0, 200)}`)
  if (schema === null) {
    expect(r.text === '', `${method} ${path} should have an empty body`)
    return undefined as T
  }
  return schema.parse(r.json)
}

/** Status and error code must match, and the body must be the contract's error envelope. */
async function fails(b: Browser, method: string, path: string, status: number, code: string, body?: unknown, opts = {}) {
  const r = await b.call(method, path, body, opts)
  expect(r.status === status, `${method} ${path} expected ${status}, got ${r.status}: ${r.text.slice(0, 200)}`)
  const env = ApiErrorBodySchema.parse(r.json)
  expect(env.error.code === code, `${method} ${path} expected code ${code}, got ${env.error.code}`)
  return env.error
}

const faults = (b: Browser, f: { plaidDown?: boolean; llmDown?: boolean }) => b.call('POST', '/__test/faults', f, { root: true })

async function main() {
  const email = `contract-${Date.now()}@example.com`
  const password = 'correct-horse-9'
  const me = new Browser()
  let accountIds: string[] = []
  let firstTxnId = ''

  console.log(`Contract check against ${BASE}\n`)

  console.log('Transport: CORS, CSRF, envelope')
  await check('preflight allows the frontend origin with credentials', async () => {
    const res = await fetch(`${BASE}/auth/login`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-requested-with' },
    })
    expect(res.headers.get('access-control-allow-origin') === 'http://localhost:5173', 'allow-origin must be the exact origin')
    expect(res.headers.get('access-control-allow-credentials') === 'true', 'allow-credentials must be true')
    const methods = res.headers.get('access-control-allow-methods') ?? ''
    for (const m of ['GET', 'POST', 'PATCH', 'DELETE']) expect(methods.includes(m), `allow-methods missing ${m}`)
    expect((res.headers.get('access-control-allow-headers') ?? '').toLowerCase().includes('x-requested-with'), 'allow-headers missing X-Requested-With')
  })
  await check('preflight refuses an unknown origin', async () => {
    const res = await fetch(`${BASE}/auth/login`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } })
    expect(!res.headers.get('access-control-allow-origin'), 'must not allow an unknown origin')
  })
  await check('a state-changing request without the CSRF header is 403 with the envelope', async () => {
    await fails(new Browser(), 'POST', '/auth/logout', 403, 'csrf_failed', undefined, { csrf: false })
  })
  await check('unauthenticated read is 401 unauthorized', async () => {
    await fails(new Browser(), 'GET', '/auth/me', 401, 'unauthorized')
  })
  await check('unknown path still uses the envelope', async () => {
    await fails(new Browser(), 'GET', '/definitely-not-a-route', 404, 'not_found')
  })

  console.log('\nAuth and profile')
  await check('register: 201 User, httpOnly + SameSite=Lax cookie, no password material', async () => {
    const r = await me.call('POST', '/auth/register', { displayName: 'Jordan Rivera', email, password })
    expect(r.status === 201, `status ${r.status}: ${r.text}`)
    UserSchema.parse(r.json)
    expect(r.json.onboardingComplete === false && r.json.riskTolerance === null && r.json.monthlyIncomeCents === null, 'new user defaults')
    const cookie = r.setCookie.join(' ').toLowerCase()
    expect(cookie.includes('httponly') && cookie.includes('samesite=lax') && cookie.includes('path=/'), `cookie attributes: ${cookie}`)
    expect(!/password|hash|salt/i.test(r.text), 'response leaks password material')
  })
  await check('register: 422 validation_error with camelCase fieldErrors', async () => {
    const e = await fails(new Browser(), 'POST', '/auth/register', 422, 'validation_error', { displayName: '', email: 'nope', password: 'short' })
    expect(e.fieldErrors && ['displayName', 'email', 'password'].every((f) => f in e.fieldErrors!), `fieldErrors: ${JSON.stringify(e.fieldErrors)}`)
  })
  await check('register: 409 email_taken (case-insensitive) with fieldErrors.email', async () => {
    const e = await fails(new Browser(), 'POST', '/auth/register', 409, 'email_taken', { displayName: 'X', email: email.toUpperCase(), password })
    expect(e.fieldErrors?.email?.length, 'fieldErrors.email missing')
  })
  await check('login: wrong password and unknown email give the same 401 invalid_credentials', async () => {
    const a = await fails(new Browser(), 'POST', '/auth/login', 401, 'invalid_credentials', { email, password: 'wrong-password-1' })
    const b = await fails(new Browser(), 'POST', '/auth/login', 401, 'invalid_credentials', { email: 'ghost@example.com', password: 'wrong-password-1' })
    expect(a.message === b.message, 'messages differ, so accounts could be discovered')
  })
  await check('GET /auth/me returns the User', async () => void (await ok(me, 'GET', '/auth/me', 200, UserSchema)))
  await check('PATCH /me saves onboarding answers', async () => {
    const u = await ok(me, 'PATCH', '/me', 200, UserSchema, {
      riskTolerance: 'moderate', goals: ['emergency_fund', 'reduce_spending'], monthlyIncomeCents: 520000, onboardingComplete: true,
    })
    expect(u.onboardingComplete && u.riskTolerance === 'moderate' && u.goals.length === 2 && u.monthlyIncomeCents === 520000, 'not saved')
  })
  await check('PATCH /me: 422 for a bad value', async () => void (await fails(me, 'PATCH', '/me', 422, 'validation_error', { riskTolerance: 'reckless' })))
  await check('preferences: defaults, then a partial PATCH returns the full object', async () => {
    const p = await ok(me, 'GET', '/me/preferences', 200, PreferencesSchema)
    expect(p.budgetAlertsEnabled && p.aiUsesProfile && p.refreshCadence === 'daily', 'defaults')
    const q = await ok(me, 'PATCH', '/me/preferences', 200, PreferencesSchema, { refreshCadence: 'manual' })
    expect(q.refreshCadence === 'manual' && q.aiUsesProfile === true, 'partial update')
    await ok(me, 'PATCH', '/me/preferences', 200, PreferencesSchema, { refreshCadence: 'daily' })
    await fails(me, 'PATCH', '/me/preferences', 422, 'validation_error', { refreshCadence: 'hourly' })
  })

  console.log('\nLinking and accounts')
  await check('empty state: accounts, summary, investments are valid with no accounts', async () => {
    expect((await ok(me, 'GET', '/accounts', 200, AccountListSchema)).items.length === 0, 'expected no accounts')
    const s = await ok(me, 'GET', '/summary', 200, SummarySchema)
    expect(s.lastSyncedAt === null && s.stale === false && s.netWorthHistory.length === 26 && s.cashflow.length === 6, 'empty summary shape')
    expect((await ok(me, 'GET', '/investments', 200, InvestmentsSchema)).holdings.length === 0, 'empty investments')
  })
  await check('POST /link/token returns a LinkToken', async () => void (await ok(me, 'POST', '/link/token', 200, LinkTokenSchema)))
  await check('POST /link/exchange: 201 with only the new accounts', async () => {
    const r = await ok(me, 'POST', '/link/exchange', 201, ExchangeResultSchema, {
      publicToken: 'public-sandbox-ins_bank', institutionId: 'ins_bank', institutionName: 'First Fake Bank',
    })
    expect(r.accounts.length === 3, `expected 3 importable accounts, got ${r.accounts.length}`)
    expect(r.accounts.every((a) => /^[A-Za-z0-9]{2,4}$/.test(a.mask)), 'masks')
    await ok(me, 'POST', '/link/exchange', 201, ExchangeResultSchema, { publicToken: 'public-sandbox-ins_broker', institutionId: 'ins_broker', institutionName: 'Fake Brokerage' })
  })
  await check('link errors: already_linked 409, invalid_public_token 400, unknown_institution 400, 422', async () => {
    const dup = await fails(me, 'POST', '/link/exchange', 409, 'already_linked', { publicToken: 'public-sandbox-ins_bank', institutionId: 'ins_bank', institutionName: 'First Fake Bank' })
    expect(dup.message === 'First Fake Bank is already linked.', `message: ${dup.message}`)
    await fails(me, 'POST', '/link/exchange', 400, 'invalid_public_token', { publicToken: 'garbage', institutionId: 'ins_other', institutionName: 'Other' })
    await fails(me, 'POST', '/link/exchange', 400, 'unknown_institution', { publicToken: 'public-sandbox-x', institutionId: 'nope', institutionName: 'Other' })
    await fails(me, 'POST', '/link/exchange', 422, 'validation_error', { publicToken: '' })
  })
  await check('the Plaid access token never appears in any response', async () => {
    for (const path of ['/accounts', '/summary', '/investments', '/transactions']) {
      const r = await me.call('GET', path)
      expect(!r.text.includes('access-sandbox'), `${path} leaks an access token`)
    }
  })
  await check('GET /accounts: five fields of money are whole cents; credit is positive-owed', async () => {
    const { items } = await ok(me, 'GET', '/accounts', 200, AccountListSchema)
    accountIds = items.map((a) => a.id)
    const credit = items.find((a) => a.type === 'credit')
    expect(credit && credit.currentBalanceCents === 82040 && credit.availableBalanceCents === null, 'credit balance')
  })

  console.log('\nTransactions, summary, investments')
  await check('GET /transactions: page shape, newest first, pagination clamp', async () => {
    const p = await ok(me, 'GET', '/transactions', 200, TransactionPageSchema)
    expect(p.page === 1 && p.pageSize === 25 && p.items.length === 25 && p.total > 25, 'defaults')
    const dates = p.items.map((t) => t.date)
    expect(dates.every((d, i) => i === 0 || d <= dates[i - 1]!), 'not newest first')
    firstTxnId = p.items[0]!.id
    expect((await ok(me, 'GET', '/transactions?pageSize=1000', 200, TransactionPageSchema)).pageSize === 100, 'pageSize clamp')
    expect((await ok(me, 'GET', '/transactions?page=0&pageSize=abc', 200, TransactionPageSchema)).page === 1, 'page/pageSize fallbacks')
    expect((await ok(me, 'GET', '/transactions?page=999', 200, TransactionPageSchema)).items.length === 0, 'past the end')
  })
  await check('GET /transactions: camelCase filters (accountId, category, search, from, to) are honoured', async () => {
    const acc = accountIds[0]!
    const byAcc = await ok(me, 'GET', `/transactions?accountId=${acc}&pageSize=100`, 200, TransactionPageSchema)
    expect(byAcc.items.every((t) => t.accountId === acc) && byAcc.total < (await ok(me, 'GET', '/transactions', 200, TransactionPageSchema)).total, 'accountId ignored')
    const cat = await ok(me, 'GET', '/transactions?category=dining&pageSize=100', 200, TransactionPageSchema)
    expect(cat.total > 0 && cat.items.every((t) => t.category === 'dining'), 'category')
    const search = await ok(me, 'GET', '/transactions?search=TACO', 200, TransactionPageSchema)
    expect(search.total > 0 && search.items.every((t) => `${t.description} ${t.merchantName ?? ''}`.toLowerCase().includes('taco')), 'search')
    const day = cat.items[0]!.date
    const ranged = await ok(me, 'GET', `/transactions?from=${day}&to=${day}&pageSize=100`, 200, TransactionPageSchema)
    expect(ranged.total > 0 && ranged.items.every((t) => t.date === day), 'from/to inclusive')
    await fails(me, 'GET', '/transactions?from=yesterday', 422, 'validation_error')
  })
  await check('Plaid sign convention: paychecks are positive income, rent is negative housing', async () => {
    const inc = await ok(me, 'GET', '/transactions?category=income&pageSize=100', 200, TransactionPageSchema)
    expect(inc.total > 0 && inc.items.every((t) => t.amountCents > 0), 'income should be positive')
    const house = await ok(me, 'GET', '/transactions?category=housing&pageSize=100', 200, TransactionPageSchema)
    expect(house.total > 0 && house.items.every((t) => t.amountCents < 0), 'housing should be negative')
  })
  await check('PATCH /transactions/{id}: category change is user-sourced; 422 then 404', async () => {
    const t = await ok(me, 'PATCH', `/transactions/${firstTxnId}`, 200, TransactionSchema, { category: 'travel' })
    expect(t.category === 'travel' && t.categorySource === 'user', 'not applied')
    await fails(me, 'PATCH', `/transactions/${firstTxnId}`, 422, 'validation_error', { category: 'gambling' })
    await fails(me, 'PATCH', '/transactions/txn_missing', 404, 'not_found', { category: 'other' })
  })
  await check('GET /summary for every range; cashflow is always six months', async () => {
    for (const range of SUMMARY_RANGES) {
      const s = await ok(me, 'GET', `/summary?range=${range}`, 200, SummarySchema)
      expect(s.range === range && s.cashflow.length === 6 && s.netWorthHistory.length === 26, `range ${range}`)
      expect(s.netWorthCents === s.cashCents + s.investmentsCents - s.debtCents, 'net worth formula')
      expect(s.spendingByCategory.every((c) => c.amountCents > 0 && c.category !== 'income' && c.category !== 'transfer'), 'spending categories')
    }
    expect((await ok(me, 'GET', '/summary?range=bogus', 200, SummarySchema)).range === '30d', 'unknown range → 30d')
  })
  await check('GET /investments: allocation ratios add up to 1', async () => {
    const inv = await ok(me, 'GET', '/investments', 200, InvestmentsSchema)
    expect(inv.holdings.length === 3 && inv.totalValueCents === 3800000, 'holdings/total')
    expect(Math.abs(inv.allocation.reduce((s, a) => s + a.ratio, 0) - 1) < 1e-9, 'ratios')
    expect(inv.performance.length >= 1, 'performance')
  })

  console.log('\nBudgets')
  let budgetId = ''
  await check('POST /budgets: 201 BudgetStatus; level and tip follow the 95% rule', async () => {
    const b = await ok(me, 'POST', '/budgets', 201, BudgetStatusSchema, { category: 'dining', limitCents: 100 })
    budgetId = b.id
    if (b.spentCents > 0) {
      expect(b.level === 'exceeded' && b.ratio > 1, `level ${b.level}`)
      expect(b.recommendation?.disclaimer === DISCLAIMER, 'tip with disclaimer expected when over budget')
    }
  })
  await check('POST /budgets: 422 limitCents (0, negative, fractional), 409 budget_exists, income not budgetable', async () => {
    for (const bad of [0, -5, 12.5]) {
      const e = await fails(me, 'POST', '/budgets', 422, 'validation_error', { category: 'groceries', limitCents: bad })
      expect(e.fieldErrors?.limitCents?.length, `fieldErrors.limitCents for ${bad}`)
    }
    const dup = await fails(me, 'POST', '/budgets', 409, 'budget_exists', { category: 'dining', limitCents: 500 })
    expect(dup.fieldErrors?.category?.length, 'fieldErrors.category')
    await fails(me, 'POST', '/budgets', 422, 'validation_error', { category: 'income', limitCents: 500 })
    expect((await ok(me, 'GET', '/budgets', 200, BudgetListSchema)).items.length === 1, 'a rejected request must not create a record')
  })
  await check('GET /budgets: month param; bad month is 422 with fieldErrors.month', async () => {
    const list = await ok(me, 'GET', '/budgets?month=2020-01', 200, BudgetListSchema)
    expect(list.month === '2020-01' && list.items[0]?.spentCents === 0, 'past month')
    const e = await fails(me, 'GET', '/budgets?month=2026-13', 422, 'validation_error')
    expect(e.fieldErrors?.month && e.message === 'Month must be YYYY-MM.', 'month error')
  })
  await check('PATCH and DELETE /budgets/{id}', async () => {
    const b = await ok(me, 'PATCH', `/budgets/${budgetId}`, 200, BudgetStatusSchema, { limitCents: 5_000_000 })
    expect(b.level === 'ok' && b.recommendation === null, 'a generous limit is ok with no tip')
    await fails(me, 'PATCH', `/budgets/${budgetId}`, 422, 'validation_error', { limitCents: 0 })
    await fails(me, 'PATCH', '/budgets/bud_missing', 404, 'not_found', { limitCents: 10 })
    await ok(me, 'DELETE', `/budgets/${budgetId}`, 204, null)
    await fails(me, 'DELETE', `/budgets/${budgetId}`, 404, 'not_found')
  })

  console.log('\nPlan and assistant')
  let planId = ''
  await check('GET /insights/plan before generating is 404 not_found', async () => void (await fails(me, 'GET', '/insights/plan', 404, 'not_found')))
  await check('POST /insights/plan: 201 with all three required parts, numbered steps, disclaimer', async () => {
    const p = await ok(me, 'POST', '/insights/plan', 201, FinancialPlanSchema)
    planId = p.id
    expect(p.disclaimer === DISCLAIMER && p.steps.every((s, i) => s.priority === i + 1), 'disclaimer / numbering')
    expect(p.savingsGoal.targetCents > 0 && p.spendingAdjustment.suggestedMonthlyCents <= p.spendingAdjustment.currentMonthlyCents, 'plan numbers')
    expect((await ok(me, 'GET', '/insights/plan', 200, FinancialPlanSchema)).id === planId, 'GET returns the same plan')
  })
  await check('assistant: send, history, and clear', async () => {
    expect((await ok(me, 'GET', '/assistant/messages', 200, ChatHistorySchema)).items.length === 0, 'starts empty')
    const r = await ok(me, 'POST', '/assistant/messages', 201, SendMessageResultSchema, { content: '  How much did I spend on dining?  ' })
    expect(r.userMessage.content === 'How much did I spend on dining?' && r.userMessage.disclaimer === null, 'user message')
    expect(r.reply.role === 'assistant' && r.reply.disclaimer === DISCLAIMER, 'reply disclaimer')
    expect((await ok(me, 'GET', '/assistant/messages', 200, ChatHistorySchema)).items.length === 2, 'history has both')
    await fails(me, 'POST', '/assistant/messages', 422, 'validation_error', { content: '   ' })
    await ok(me, 'DELETE', '/assistant/messages', 204, null)
    expect((await ok(me, 'GET', '/assistant/messages', 200, ChatHistorySchema)).items.length === 0, 'cleared')
  })

  console.log('\nOutages keep existing data')
  await check('aggregator outage: refresh is 503, accounts go stale, balances and timestamps are kept', async () => {
    const before = await ok(me, 'GET', '/accounts', 200, AccountListSchema)
    await faults(me, { plaidDown: true })
    const e = await fails(me, 'POST', '/accounts/refresh', 503, 'aggregator_unavailable')
    expect(e.message === "We couldn't reach your bank. Showing your last successful update.", `message: ${e.message}`)
    const after = await ok(me, 'GET', '/accounts', 200, AccountListSchema)
    for (const a of after.items) {
      const b = before.items.find((x) => x.id === a.id)!
      expect(a.status === 'stale' && a.currentBalanceCents === b.currentBalanceCents && a.lastSyncedAt === b.lastSyncedAt, 'last-known-good data was not preserved')
    }
    expect((await ok(me, 'GET', '/summary', 200, SummarySchema)).stale === true, 'summary.stale')
    await fails(me, 'POST', '/link/token', 503, 'aggregator_unavailable')
    await faults(me, {})
    const ref = await ok(me, 'POST', '/accounts/refresh', 200, RefreshResultSchema)
    expect(ref.accounts.every((a) => a.status === 'ok'), 'refresh repairs stale accounts')
  })
  await check('model outage: chat and plan are 503, nothing changes; budgets still succeed', async () => {
    await ok(me, 'POST', '/assistant/messages', 201, SendMessageResultSchema, { content: 'hello' })
    const beforeChat = (await ok(me, 'GET', '/assistant/messages', 200, ChatHistorySchema)).items.length
    await faults(me, { llmDown: true })
    const e = await fails(me, 'POST', '/assistant/messages', 503, 'llm_unavailable', { content: 'again' })
    expect(e.message === 'AI assistant is temporarily unavailable.', `message: ${e.message}`)
    expect((await ok(me, 'GET', '/assistant/messages', 200, ChatHistorySchema)).items.length === beforeChat, 'history changed')
    await fails(me, 'POST', '/insights/plan', 503, 'llm_unavailable')
    expect((await ok(me, 'GET', '/insights/plan', 200, FinancialPlanSchema)).id === planId, 'previous plan lost')
    await ok(me, 'POST', '/budgets', 201, BudgetStatusSchema, { category: 'groceries', limitCents: 100 })
    await ok(me, 'GET', '/budgets', 200, BudgetListSchema)
    await faults(me, {})
  })

  console.log('\nIsolation, unlink, sign-out, deletion')
  await check('another user cannot see or touch this user’s data (404, never 403)', async () => {
    const other = new Browser()
    await ok(other, 'POST', '/auth/register', 201, UserSchema, { displayName: 'Sam', email: `sam-${Date.now()}@example.com`, password })
    expect((await ok(other, 'GET', '/accounts', 200, AccountListSchema)).items.length === 0, 'accounts leaked')
    expect((await ok(other, 'GET', '/transactions', 200, TransactionPageSchema)).total === 0, 'transactions leaked')
    expect((await ok(other, 'GET', '/budgets', 200, BudgetListSchema)).items.length === 0, 'budgets leaked')
    await fails(other, 'DELETE', `/accounts/${accountIds[0]}`, 404, 'not_found')
    await fails(other, 'PATCH', `/transactions/${firstTxnId}`, 404, 'not_found', { category: 'other' })
    await fails(other, 'GET', '/insights/plan', 404, 'not_found')
    expect((await ok(other, 'GET', '/assistant/messages', 200, ChatHistorySchema)).items.length >= 0, 'chat')
  })
  await check('DELETE /accounts/{id}: 204, then 404; transactions for it are gone', async () => {
    const id = accountIds[0]!
    await ok(me, 'DELETE', `/accounts/${id}`, 204, null)
    await fails(me, 'DELETE', `/accounts/${id}`, 404, 'not_found')
    expect((await ok(me, 'GET', `/transactions?accountId=${id}`, 200, TransactionPageSchema)).total === 0, 'orphaned transactions')
  })
  await check('logout: 204, session ends; logging out again is still 204', async () => {
    await ok(me, 'POST', '/auth/logout', 204, null)
    await fails(me, 'GET', '/auth/me', 401, 'unauthorized')
    await ok(me, 'POST', '/auth/logout', 204, null)
  })
  await check('DELETE /me: 204, session ends, old credentials stop working', async () => {
    await ok(me, 'POST', '/auth/login', 200, UserSchema, { email, password })
    await ok(me, 'DELETE', '/me', 204, null)
    await fails(me, 'GET', '/auth/me', 401, 'unauthorized')
    await fails(new Browser(), 'POST', '/auth/login', 401, 'invalid_credentials', { email, password })
  })

  console.log(`\n${passed} passed, ${failures.length} failed`)
  if (failures.length) {
    console.log('\nFailures:\n - ' + failures.join('\n - '))
    process.exit(1)
  }
}

main().catch((e) => {
  console.error('Could not run the check. Is the server up?', e instanceof Error ? e.message : e)
  process.exit(2)
})
