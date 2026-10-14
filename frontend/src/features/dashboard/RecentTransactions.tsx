import { ArrowRight, Clock, ReceiptText } from 'lucide-react'
import { Link } from 'react-router'
import type { TransactionQuery } from '@/api/schemas'
import { useTransactions } from '@/api/transactions'
import { CategoryLabel } from '@/components/category'
import { Money } from '@/components/Money'
import { QueryState } from '@/components/QueryState'
import { Badge } from '@/components/ui/Badge'
import { buttonClasses } from '@/components/ui/buttonClasses'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { EmptyState, Skeleton } from '@/components/ui/Feedback'
import { cn } from '@/lib/cn'
import { formatDate } from '@/lib/format'

const RECENT: TransactionQuery = { pageSize: 5 }

function ListSkeleton() {
  return (
    <div role="status">
      <span className="sr-only">Loading recent transactions…</span>
      <div aria-hidden className="flex flex-col gap-4">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-10" />
        ))}
      </div>
    </div>
  )
}

/** The five latest transactions across all accounts. A stacked list, so it never scrolls sideways on phones. */
export function RecentTransactions({ className }: { className?: string }) {
  const transactions = useTransactions(RECENT)
  return (
    <Card role="region" aria-label="Recent transactions" className={cn('flex flex-col', className)}>
      <CardHeader
        title="Recent transactions"
        description="Your latest activity across all accounts"
        action={
          <Link to="/transactions" className={buttonClasses('ghost', 'sm')}>
            View all <span className="sr-only">transactions</span>
            <ArrowRight aria-hidden className="size-4" />
          </Link>
        }
      />
      <CardBody className="pt-4">
        <QueryState query={transactions} loading={<ListSkeleton />} errorTitle="We couldn’t load your transactions">
          {(page) =>
            page.items.length === 0 ? (
              <EmptyState icon={<ReceiptText aria-hidden />} title="No transactions yet" className="py-8">
                New purchases and deposits will show up here after your next update.
              </EmptyState>
            ) : (
              <ul className="flex flex-col divide-y divide-line text-ink">
                {page.items.map((t) => (
                  <li key={t.id} className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{t.merchantName ?? t.description}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-2">
                        <time dateTime={t.date}>{formatDate(t.date, 'short')}</time>
                        <CategoryLabel category={t.category} />
                        {t.pending ? (
                          <Badge icon={<Clock aria-hidden className="size-3" />}>Pending</Badge>
                        ) : null}
                      </p>
                    </div>
                    <Money cents={t.amountCents} tone="signed" className="shrink-0 text-sm font-medium tabular" />
                  </li>
                ))}
              </ul>
            )
          }
        </QueryState>
      </CardBody>
    </Card>
  )
}
