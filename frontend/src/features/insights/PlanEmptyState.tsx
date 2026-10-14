import { ChartPie, PiggyBank, Sparkles, Wallet } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/Feedback'

const PARTS = [
  { label: 'A savings goal', Icon: PiggyBank },
  { label: 'A spending adjustment', Icon: Wallet },
  { label: 'A comment on your investments', Icon: ChartPie },
] as const

/** No plan yet: explain what the plan contains and where it comes from before asking for it (SC-03). */
export function PlanEmptyState({ onGenerate, showAction = true }: { onGenerate: () => void; showAction?: boolean }) {
  return (
    <Card>
      <EmptyState
        icon={<Sparkles aria-hidden />}
        title="You don’t have a plan yet"
        action={
          showAction ? (
            <Button size="lg" className="mt-2" icon={<Sparkles aria-hidden className="size-4" />} onClick={onGenerate}>
              Generate my plan
            </Button>
          ) : null
        }
      >
        <p>We&rsquo;ll look at your recent balances and spending and write a short, plain-language plan with three parts:</p>
        <ul className="mx-auto mt-4 flex w-fit flex-col gap-2 text-left text-ink">
          {PARTS.map(({ label, Icon }) => (
            <li key={label} className="flex items-center gap-2">
              <Icon aria-hidden className="size-4 shrink-0 text-accent" />
              {label}
            </li>
          ))}
        </ul>
        <p className="mt-4">
          It&rsquo;s built only from your linked-account data. It&rsquo;s educational, not licensed financial advice, and it takes a few
          seconds to create.
        </p>
      </EmptyState>
    </Card>
  )
}
