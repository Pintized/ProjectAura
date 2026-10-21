import { CircleCheck, Landmark, Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { useAccounts, useRefreshAccounts } from '@/api/accounts'
import { useMe } from '@/api/auth'
import { errorMessage, isApiError } from '@/api/http'
import type { SummaryRange } from '@/api/schemas'
import { useSummary } from '@/api/summary'
import { LastUpdated, RelinkNeededBanner, StaleDataBanner } from '@/components/LastUpdated'
import { QueryState } from '@/components/QueryState'
import { Term } from '@/components/Term'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { buttonClasses } from '@/components/ui/buttonClasses'
import { Card } from '@/components/ui/Card'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback'
import { PageHeader } from '@/components/ui/PageHeader'
import { BudgetAlerts } from './BudgetAlerts'
import { greeting } from './greeting'
import { KpiRow, KpiRowSkeleton } from './KpiRow'
import { PlanSummaryCard } from './PlanSummaryCard'
import { RecentTransactions } from './RecentTransactions'
import { SpendingSection } from './SpendingSection'
import { CashflowCard, NetWorthCard, TrendCardsSkeleton } from './TrendCards'

/** UC-DASH-01 precondition not met: nothing linked yet, so point to linking instead of empty charts. */
function NoAccounts() {
  return (
    <Card>
      <EmptyState
        icon={<Landmark aria-hidden />}
        title="Link your first account"
        className="py-16"
        action={
          <Link to="/accounts" className={buttonClasses('primary', 'md', 'mt-2')}>
            <Plus aria-hidden className="size-4" />
            Link an account
          </Link>
        }
      >
        <p>Connect your bank to see your balances, spending, and a personal plan in one place.</p>
        <p className="mt-2">
          Aura Economics only gets <Term term="read-only access">read-only access</Term>. It can see your balances and transactions, but it can
          never move money.
        </p>
      </EmptyState>
    </Card>
  )
}

function DashboardSkeleton() {
  return (
    <div role="status" className="flex flex-col gap-8">
      <span className="sr-only">Loading your dashboard…</span>
      <div aria-hidden className="flex flex-col gap-8">
        <KpiRowSkeleton />
        <div className="grid gap-6 xl:grid-cols-5">
          <Skeleton className="h-80 xl:col-span-3" />
          <Skeleton className="h-80 xl:col-span-2" />
        </div>
      </div>
    </div>
  )
}

/**
 * Home / Dashboard (instructor-required; UC-DASH-01 step 6; Scope FR6–FR8; Charter G-01).
 * One read-only overview: balances, budget alerts, the AI plan summary, recent activity,
 * trends, and range-scoped spending. Every section keeps its data on screen while it refetches.
 */
export default function DashboardPage() {
  const me = useMe()
  const accounts = useAccounts()
  const [range, setRange] = useState<SummaryRange>('30d')
  // Balances, trends, and sync status don't depend on the range, so they always read the default
  // summary (cached after the first load). Only the spending section follows the selected range,
  // so a range that fails to load can't take the rest of the page down with it.
  const overview = useSummary('30d')
  const spending = useSummary(range)
  const refresh = useRefreshAccounts()

  const hasAccounts = (accounts.data?.length ?? 0) > 0
  const s = overview.data
  // NFR-REL-001 / UC-DASH-01 alt 4a: an aggregator outage keeps last-known-good data on screen.
  const aggregatorDown = isApiError(refresh.error) && refresh.error.code === 'aggregator_unavailable'
  // summary.stale also counts accounts that need relinking (status "error"). Those get their own
  // alert, because waiting or "Try again" can't fix them. The banners render inside the accounts
  // QueryState, so the list is loaded whenever this matters.
  const needsRelink = accounts.data?.some((a) => a.status === 'error') ?? false
  const anyStale = accounts.data?.some((a) => a.status === 'stale') ?? false
  const showStale = aggregatorDown || anyStale || (s?.stale === true && !needsRelink)
  const refreshFailed = refresh.isError && !aggregatorDown

  return (
    <>
      <PageHeader
        title={greeting(me.data?.displayName)}
        description={accounts.data?.length === 0 ? 'Let’s get your dashboard set up.' : 'Here’s where your money stands today.'}
        actions={
          hasAccounts ? (
            <>
              <LastUpdated at={s?.lastSyncedAt} stale={s?.stale} />
              <Button
                variant="secondary"
                size="sm"
                icon={<RefreshCw aria-hidden className="size-4" />}
                loading={refresh.isPending}
                onClick={() => refresh.mutate()}
              >
                Refresh
              </Button>
            </>
          ) : null
        }
      />

      {/* Always mounted, so the result of a manual refresh is announced politely. */}
      <div role="status">
        {refresh.isSuccess ? (
          <p className="mb-6 flex items-center gap-2 rounded-lg bg-good-soft px-4 py-3 text-sm text-ink">
            <CircleCheck aria-hidden className="size-4 shrink-0 text-good" />
            Your accounts are up to date.
          </p>
        ) : null}
      </div>

      <QueryState query={accounts} loading={<DashboardSkeleton />} errorTitle="We couldn’t load your accounts">
        {(list) =>
          list.length === 0 ? (
            <NoAccounts />
          ) : (
            <div className="flex flex-col gap-8">
              {showStale || refreshFailed || needsRelink ? (
                <div className="flex flex-col gap-3">
                  <RelinkNeededBanner accounts={list} />
                  {showStale ? (
                    <StaleDataBanner
                      at={s?.lastSyncedAt}
                      action={
                        <Button variant="secondary" size="sm" loading={refresh.isPending} onClick={() => refresh.mutate()}>
                          Try again
                        </Button>
                      }
                    />
                  ) : null}
                  {refreshFailed ? (
                    <Alert tone="bad" title="We couldn’t refresh your accounts">
                      {errorMessage(refresh.error)}
                    </Alert>
                  ) : null}
                </div>
              ) : null}

              {s ? (
                <KpiRow summary={s} />
              ) : overview.isError ? (
                <Card>
                  <ErrorState title="We couldn’t load your balances" message={errorMessage(overview.error)} onRetry={() => void overview.refetch()} />
                </Card>
              ) : (
                <KpiRowSkeleton />
              )}

              <BudgetAlerts />

              <div className="grid gap-6 xl:grid-cols-5">
                <PlanSummaryCard className="xl:col-span-3" />
                <RecentTransactions className="xl:col-span-2" />
              </div>

              {/* The balances error above already covers a failed overview, so the trends just step aside. */}
              {s ? (
                <div className="grid gap-6 xl:grid-cols-2">
                  <NetWorthCard history={s.netWorthHistory} />
                  <CashflowCard cashflow={s.cashflow} />
                </div>
              ) : overview.isError ? null : (
                <TrendCardsSkeleton />
              )}

              <SpendingSection query={spending} range={range} onRangeChange={setRange} />
            </div>
          )
        }
      </QueryState>
    </>
  )
}
