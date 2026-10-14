import { House, Landmark, PiggyBank, ReceiptText, Settings, Sparkles, UserRound } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export interface NavItem {
  to: string
  label: string
  Icon: LucideIcon
}

/** Primary navigation. Instructor/sponsor-required pages are Dashboard, Profile, and Settings. */
export const PRIMARY_NAV: NavItem[] = [
  { to: '/dashboard', label: 'Dashboard', Icon: House },
  { to: '/accounts', label: 'Accounts', Icon: Landmark },
  { to: '/transactions', label: 'Transactions', Icon: ReceiptText },
  { to: '/budgets', label: 'Budgets', Icon: PiggyBank },
  { to: '/insights', label: 'AI plan', Icon: Sparkles },
]

export const SECONDARY_NAV: NavItem[] = [
  { to: '/profile', label: 'Profile', Icon: UserRound },
  { to: '/settings', label: 'Settings', Icon: Settings },
]
