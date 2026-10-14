import {
  BadgeCheck,
  ChartPie,
  CircleCheck,
  CreditCard,
  type LucideIcon,
  Minus,
  PiggyBank,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  Wallet,
} from 'lucide-react'
import type { FinancialPlan, RiskTolerance } from '@/api/schemas'
import type { Tone } from '@/components/ui/Badge'

type HealthLabel = FinancialPlan['healthLabel']
type StepArea = FinancialPlan['steps'][number]['area']
type Trend = FinancialPlan['patterns'][number]['trend']

/** Overall plan health. Always rendered as icon + text, never color alone (NFR-UI-002). */
export const HEALTH_META: Record<HealthLabel, { label: string; tone: Tone; Icon: LucideIcon }> = {
  needs_attention: { label: 'Needs attention', tone: 'warn', Icon: TriangleAlert },
  on_track: { label: 'On track', tone: 'info', Icon: CircleCheck },
  strong: { label: 'Strong', tone: 'good', Icon: BadgeCheck },
}

/** Which part of your finances a next step touches. Categorical, so neutral tone with an icon. */
export const AREA_META: Record<StepArea, { label: string; Icon: LucideIcon }> = {
  savings: { label: 'Savings', Icon: PiggyBank },
  spending: { label: 'Spending', Icon: Wallet },
  investing: { label: 'Investing', Icon: ChartPie },
  debt: { label: 'Debt', Icon: CreditCard },
}

/** Direction of a noticed pattern. `label` is the screen-reader equivalent of the icon. */
export const TREND_META: Record<Trend, { label: string; Icon: LucideIcon }> = {
  up: { label: 'Going up', Icon: TrendingUp },
  down: { label: 'Going down', Icon: TrendingDown },
  flat: { label: 'Holding steady', Icon: Minus },
}

export const RISK_LABEL: Record<RiskTolerance, string> = {
  conservative: 'Conservative',
  moderate: 'Moderate',
  aggressive: 'Aggressive',
}
