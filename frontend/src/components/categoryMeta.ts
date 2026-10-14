import {
  ArrowLeftRight,
  Banknote,
  Car,
  Clapperboard,
  Ellipsis,
  HeartPulse,
  House,
  Plane,
  Repeat,
  ShoppingBag,
  ShoppingCart,
  Utensils,
  Zap,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { CategoryId } from '@/api/schemas'

export const CATEGORY_META: Record<CategoryId, { label: string; Icon: LucideIcon }> = {
  income: { label: 'Income', Icon: Banknote },
  housing: { label: 'Housing', Icon: House },
  groceries: { label: 'Groceries', Icon: ShoppingCart },
  dining: { label: 'Dining out', Icon: Utensils },
  transportation: { label: 'Transportation', Icon: Car },
  utilities: { label: 'Utilities', Icon: Zap },
  subscriptions: { label: 'Subscriptions', Icon: Repeat },
  shopping: { label: 'Shopping', Icon: ShoppingBag },
  health: { label: 'Health', Icon: HeartPulse },
  entertainment: { label: 'Entertainment', Icon: Clapperboard },
  travel: { label: 'Travel', Icon: Plane },
  transfer: { label: 'Transfer', Icon: ArrowLeftRight },
  other: { label: 'Other', Icon: Ellipsis },
}

export function categoryLabel(id: CategoryId): string {
  return CATEGORY_META[id].label
}
