/**
 * In-browser "database" behind the mock backend. It is persisted to localStorage so linked
 * accounts, budgets, and chat survive reloads, just as they would with a real server.
 * Settings → Demo controls → "Reset demo data" calls `resetMockDb()`.
 *
 * Passwords are salted SHA-256 hashes here, only so plaintext never appears even in mock
 * storage (NFR-SEC-001). The real backend must use a password-hashing KDF (bcrypt/argon2).
 */
import type {
  Account,
  BudgetStatus,
  ChatMessage,
  FinancialPlan,
  Holding,
  Preferences,
  Transaction,
  User,
} from '../schemas'
import { DEMO_EMAIL, DEMO_PASSWORD } from './demo'
import { MOCK_INSTITUTIONS, generateInstitutionData } from './seed'

export interface UserRecord extends User {
  passwordHash: string
  salt: string
  /** Two-step sign-in. Absent until the user first sets it up (and in databases saved before it existed). */
  mfa?: MfaRecord
}
export interface MfaRecord {
  enabled: boolean
  secret: string | null
  lastStep: number | null
  /** Backup codes, stored hashed like passwords. */
  recoveryCodes: Array<{ hash: string; used: boolean }>
}
export interface ResetTokenRecord {
  tokenHash: string
  userId: string
  expiresAt: string
}
export interface BudgetRecord {
  id: string
  userId: string
  category: BudgetStatus['category']
  limitCents: number
  createdAt: string
}
export type Owned<T> = T & { userId: string }

export interface MockDb {
  version: 1
  users: UserRecord[]
  accounts: Owned<Account>[]
  transactions: Owned<Transaction>[]
  holdings: Owned<Holding>[]
  performance: Record<string, Array<{ date: string; valueCents: number }>>
  budgets: BudgetRecord[]
  plans: Owned<FinancialPlan>[]
  chats: Owned<ChatMessage>[]
  preferences: Record<string, Preferences>
  /** Simulates the backend's httpOnly session cookie. */
  sessionUserId: string | null
  /** Password reset links (absent in databases saved before password reset existed). */
  resetTokens?: ResetTokenRecord[]
  /**
   * Mock only: the newest reset link, so demo mode can show it on screen instead of emailing it. The real backend
   * only ever emails the link.
   */
  lastResetLink?: string | null
}

export { DEMO_EMAIL, DEMO_PASSWORD } from './demo'

const STORAGE_KEY = 'aura-economics.mock-db.v1'
export const DEFAULT_PREFERENCES: Preferences = {
  budgetAlertsEnabled: true,
  aiUsesProfile: true,
  refreshCadence: 'daily',
}

let cache: MockDb | null = null
let seeding: Promise<MockDb> | null = null

export function newId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 18)
  return `${prefix}_${random}`
}

export async function hashPassword(password: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${password}`)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

function emptyDb(): MockDb {
  return {
    version: 1,
    users: [],
    accounts: [],
    transactions: [],
    holdings: [],
    performance: {},
    budgets: [],
    plans: [],
    chats: [],
    preferences: {},
    sessionUserId: null,
  }
}

/** Attach a newly linked institution's fabricated data to a user. */
export function linkInstitution(db: MockDb, userId: string, institutionId: string, now = new Date()): Owned<Account>[] {
  const institution = MOCK_INSTITUTIONS.find((i) => i.id === institutionId)
  if (!institution) throw new Error(`Unknown institution ${institutionId}`)
  const data = generateInstitutionData(userId, institution, now)
  const accounts = data.accounts.map((a) => ({ ...a, userId }))
  db.accounts.push(...accounts)
  db.transactions.push(...data.transactions.map((t) => ({ ...t, userId })))
  db.holdings.push(...data.holdings.map((h) => ({ ...h, userId })))
  if (data.performance.length) db.performance[userId] = data.performance
  return accounts
}

/** A fully onboarded demo user with linked accounts and budgets in each alert state. */
async function seedDemo(now = new Date()): Promise<MockDb> {
  const db = emptyDb()
  const salt = 'demo-salt'
  const demo: UserRecord = {
    id: 'usr_demo',
    email: DEMO_EMAIL,
    displayName: 'Jordan Rivera',
    createdAt: new Date(now.getTime() - 200 * 86_400_000).toISOString(),
    onboardingComplete: true,
    riskTolerance: 'moderate',
    goals: ['emergency_fund', 'reduce_spending', 'invest_more'],
    monthlyIncomeCents: 520_000,
    salt,
    passwordHash: await hashPassword(DEMO_PASSWORD, salt),
  }
  db.users.push(demo)
  db.preferences[demo.id] = { ...DEFAULT_PREFERENCES }
  linkInstitution(db, demo.id, 'ins_mock_platypus', now)
  linkInstitution(db, demo.id, 'ins_mock_houndstooth', now)

  // Budgets sized from this month's actual fabricated spending, so the demo always shows
  // ok, warning (≥95%, UC-BUD-01), and exceeded states.
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const spent = (category: string) =>
    -db.transactions
      .filter((t) => t.userId === demo.id && t.category === category && t.date.startsWith(month) && t.amountCents < 0)
      .reduce((s, t) => s + t.amountCents, 0)
  const roundUp10 = (cents: number) => Math.max(5000, Math.ceil(cents / 1000) * 1000)
  const created = new Date(now.getTime() - 20 * 86_400_000).toISOString()
  const budget = (category: BudgetRecord['category'], limitCents: number): BudgetRecord => ({
    id: newId('bud'),
    userId: demo.id,
    category,
    limitCents,
    createdAt: created,
  })
  const dining = spent('dining')
  db.budgets.push(
    budget('groceries', roundUp10(spent('groceries') * 1.8 + 20000)),
    budget('dining', dining > 0 ? Math.max(1000, Math.round(dining / 0.965 / 100) * 100) : 25000),
    budget('shopping', roundUp10(spent('shopping') * 1.4 + 10000)),
    budget('entertainment', 12000),
  )
  db.sessionUserId = null
  return db
}

function load(): MockDb | null {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as MockDb
    return parsed.version === 1 ? parsed : null
  } catch {
    return null
  }
}

export function commit(db: MockDb): void {
  cache = db
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(db))
  } catch {
    /* quota or unavailable storage: keep the in-memory copy */
  }
}

export async function getDb(): Promise<MockDb> {
  if (cache) return cache
  const stored = load()
  if (stored) {
    cache = stored
    return stored
  }
  seeding ??= seedDemo().then((db) => {
    commit(db)
    seeding = null
    return db
  })
  return seeding
}

/** Wipe everything and re-seed the demo user. Also used before each test. */
export async function resetMockDb(): Promise<MockDb> {
  cache = null
  seeding = null
  try {
    globalThis.localStorage?.removeItem(STORAGE_KEY)
  } catch {
    /* ignore */
  }
  return getDb()
}

export function sessionUser(db: MockDb): UserRecord | null {
  return db.users.find((u) => u.id === db.sessionUserId) ?? null
}

/** Strip server-only fields before returning a user over the "wire". */
export function toPublicUser(record: UserRecord): User {
  const { passwordHash: _hash, salt: _salt, mfa: _mfa, ...user } = record
  return user
}

/** SHA-256 hex, for backup codes and reset tokens (only hashes are kept, as on the backend). */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Mock only: the newest password reset link, which demo mode shows on screen. */
export async function lastResetLink(): Promise<string | null> {
  return (await getDb()).lastResetLink ?? null
}
