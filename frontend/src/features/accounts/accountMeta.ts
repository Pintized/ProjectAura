import { CreditCard, PiggyBank, TrendingUp, Wallet } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { Account, AccountType } from '@/api/schemas'

export const ACCOUNT_TYPE_META: Record<AccountType, { label: string; Icon: LucideIcon }> = {
  checking: { label: 'Checking', Icon: Wallet },
  savings: { label: 'Savings', Icon: PiggyBank },
  credit: { label: 'Credit card', Icon: CreditCard },
  investment: { label: 'Investment', Icon: TrendingUp },
}

export function accountTypeLabel(type: AccountType): string {
  return ACCOUNT_TYPE_META[type].label
}

/** "Everyday Checking ••4821", for places that can only hold plain text (e.g. <option>). */
export function accountShortName(account: Pick<Account, 'name' | 'mask'>): string {
  return `${account.name} ••${account.mask}`
}

export interface InstitutionGroup {
  institutionId: string
  institutionName: string
  accounts: Account[]
}

/** One group per linked institution, in the order the server lists accounts. */
export function groupByInstitution(accounts: readonly Account[]): InstitutionGroup[] {
  const groups = new Map<string, InstitutionGroup>()
  for (const account of accounts) {
    const group = groups.get(account.institutionId)
    if (group) group.accounts.push(account)
    else groups.set(account.institutionId, { institutionId: account.institutionId, institutionName: account.institutionName, accounts: [account] })
  }
  return [...groups.values()]
}

export interface AccountTotals {
  cashCents: number
  investmentsCents: number
  /** Credit balances follow the institution's sign: positive = owed. */
  owedCents: number
  netCents: number
}

export function accountTotals(accounts: readonly Account[]): AccountTotals {
  let cashCents = 0
  let investmentsCents = 0
  let owedCents = 0
  for (const a of accounts) {
    if (a.type === 'credit') owedCents += a.currentBalanceCents
    else if (a.type === 'investment') investmentsCents += a.currentBalanceCents
    else cashCents += a.currentBalanceCents
  }
  return { cashCents, investmentsCents, owedCents, netCents: cashCents + investmentsCents - owedCents }
}

/** Oldest sync across accounts: the honest "as of" time for a combined view (NFR-REL-001). */
export function oldestSync(accounts: readonly Account[]): string | null {
  let oldest: string | null = null
  for (const a of accounts) {
    if (oldest === null || Date.parse(a.lastSyncedAt) < Date.parse(oldest)) oldest = a.lastSyncedAt
  }
  return oldest
}
