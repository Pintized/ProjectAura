/**
 * Institutions offered by the mock "Plaid Link" dialog. Names are Plaid Sandbox's fictional
 * banks. Kept separate from seed.ts so UI code can import it without pulling in the generator.
 */
import type { AccountType } from '../schemas'

export interface MockInstitution {
  id: string
  name: string
  products: AccountType[]
}

export const MOCK_INSTITUTIONS: MockInstitution[] = [
  { id: 'ins_mock_platypus', name: 'First Platypus Bank', products: ['checking', 'savings', 'credit'] },
  { id: 'ins_mock_tartan', name: 'Tartan Bank', products: ['checking', 'credit'] },
  { id: 'ins_mock_houndstooth', name: 'Houndstooth Bank', products: ['investment'] },
]

/** Plaid Sandbox's documented test credentials. Anything else fails, like the real sandbox. */
export const SANDBOX_USERNAME = 'user_good'
export const SANDBOX_PASSWORD = 'pass_good'
