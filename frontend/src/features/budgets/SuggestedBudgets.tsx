import { Plus } from 'lucide-react'
import { useId } from 'react'
import type { CategoryId, SpendingCategoryId } from '@/api/schemas'
import { useSummary } from '@/api/summary'
import { CategoryLabel } from '@/components/category'
import { categoryLabel } from '@/components/categoryMeta'
import { LastUpdated } from '@/components/LastUpdated'
import { QueryState } from '@/components/QueryState'
import { Button } from '@/components/ui/Button'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { Skeleton } from '@/components/ui/Feedback'
import { formatMoney } from '@/lib/format'
import { suggestBudgets } from './budgetForm'

function SuggestionsLoading() {
  return (
    <div className="flex flex-col gap-4">
      <span role="status" className="sr-only">
        Loading suggestions…
      </span>
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  )
}

/**
 * Budget ideas from real spending: the top unbudgeted categories over the last 30 days, each
 * pre-filled at about 110% of that spending (rounded up to $10) so the first limit is realistic.
 */
export function SuggestedBudgets({
  budgeted,
  onCreate,
}: {
  budgeted: readonly CategoryId[]
  onCreate: (category: SpendingCategoryId, limitCents: number) => void
}) {
  const summary = useSummary('30d')
  const headingId = useId()
  return (
    <Card>
      <section aria-labelledby={headingId}>
        <CardHeader
          title={<span id={headingId}>Suggested budgets</span>}
          description="Based on what you spent in the last 30 days. Each suggestion is about 10% above that, rounded up to the next $10."
        />
        <CardBody className="pt-4">
          <QueryState query={summary} loading={<SuggestionsLoading />} errorTitle="We couldn’t load suggestions">
            {(data) => {
              const suggestions = suggestBudgets(data.spendingByCategory, budgeted)
              return (
                <div className="flex flex-col gap-4">
                  {suggestions.length === 0 ? (
                    <p className="text-sm text-ink-2">
                      {data.spendingByCategory.length === 0
                        ? 'No spending in the last 30 days yet. Once your linked accounts show spending, we’ll suggest budgets here.'
                        : 'Every category you spent on in the last 30 days already has a budget. Nice work.'}
                    </p>
                  ) : (
                    <ul className="flex flex-col divide-y divide-line">
                      {suggestions.map((s) => (
                        <li key={s.category} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-ink">
                              <CategoryLabel category={s.category} />
                            </p>
                            <p className="tabular mt-0.5 text-sm text-ink-2">
                              {formatMoney(s.spentCents)} spent in the last 30 days · suggested limit {formatMoney(s.limitCents, { whole: true })} a month
                            </p>
                          </div>
                          <Button variant="secondary" size="sm" icon={<Plus aria-hidden className="size-4" />} onClick={() => onCreate(s.category, s.limitCents)}>
                            Create <span className="sr-only">{categoryLabel(s.category)} budget</span>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <LastUpdated at={data.lastSyncedAt} stale={data.stale} />
                </div>
              )
            }}
          </QueryState>
        </CardBody>
      </section>
    </Card>
  )
}
