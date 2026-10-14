import { useId } from 'react'
import { Link } from 'react-router'
import { useBudgets } from '@/api/budgets'
import { errorMessage } from '@/api/http'
import { usePreferences } from '@/api/profile'
import type { BudgetStatus } from '@/api/schemas'
import { categoryLabel } from '@/components/categoryMeta'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { buttonClasses } from '@/components/ui/buttonClasses'
import { cn } from '@/lib/cn'
import { budgetAlertCopy } from './budgetAlertCopy'

function BudgetAlert({ budget }: { budget: BudgetStatus }) {
  const label = categoryLabel(budget.category)
  const { title, detail } = budgetAlertCopy(budget)
  return (
    <Alert
      tone={budget.level === 'exceeded' ? 'bad' : 'warn'}
      title={title}
      className="h-full"
      action={
        <Link to="/budgets" className={buttonClasses('secondary', 'sm')}>
          Review <span className="sr-only">{label} budget</span>
        </Link>
      }
    >
      <strong>{label}</strong>: {detail}
    </Alert>
  )
}

/**
 * UC-BUD-01 step 3: categories at 95% or more of their monthly budget. Honors the user's
 * "budget alerts" preference, and waits for it so alerts never flash on and then off.
 */
export function BudgetAlerts() {
  const headingId = useId()
  const prefs = usePreferences()
  const budgets = useBudgets()

  if (prefs.isPending || prefs.data?.budgetAlertsEnabled === false) return null
  if (!budgets.data) {
    if (!budgets.isError) return null
    return (
      <Alert
        tone="bad"
        title="We couldn’t check your budgets"
        action={
          <Button variant="secondary" size="sm" onClick={() => void budgets.refetch()}>
            Try again
          </Button>
        }
      >
        {errorMessage(budgets.error)}
      </Alert>
    )
  }

  const alerts = budgets.data.items
    .filter((b) => b.level !== 'ok')
    .sort((a, b) => (a.level === b.level ? b.ratio - a.ratio : a.level === 'exceeded' ? -1 : 1))
  // No alerts is the good outcome: nothing to show.
  if (!alerts.length) return null

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="sr-only">
        Budget alerts
      </h2>
      <ul className={cn('grid gap-3', alerts.length > 1 && 'xl:grid-cols-2')}>
        {alerts.map((b) => (
          <li key={b.id}>
            <BudgetAlert budget={b} />
          </li>
        ))}
      </ul>
    </section>
  )
}
