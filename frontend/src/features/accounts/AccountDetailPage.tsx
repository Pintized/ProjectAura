import { ArrowLeft, SearchX, TrendingUp } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { useAccounts, useRefreshAccounts } from '@/api/accounts'
import { errorMessage, isApiError } from '@/api/http'
import { type Account, ASSET_CLASSES, type Holding, type Investments } from '@/api/schemas'
import { useInvestments } from '@/api/summary'
import { AllocationBar, type AllocationSlice } from '@/components/charts/AllocationBar'
import { ASSET_CLASS_LABEL } from '@/components/charts/assetClass'
import { ChartCard } from '@/components/charts/ChartCard'
import { TrendChart } from '@/components/charts/TrendChart'
import { LastUpdated, StaleDataBanner } from '@/components/LastUpdated'
import { Money } from '@/components/Money'
import { QueryState } from '@/components/QueryState'
import { StatTile } from '@/components/StatTile'
import { Term } from '@/components/Term'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { buttonClasses } from '@/components/ui/buttonClasses'
import { Card, CardHeader } from '@/components/ui/Card'
import { EmptyState, PageLoader } from '@/components/ui/Feedback'
import { PageHeader } from '@/components/ui/PageHeader'
import { formatDate, formatMoney, formatPercent, formatQuantity } from '@/lib/format'
import { TransactionTable } from '@/features/transactions/TransactionTable'
import { AccountMask } from './AccountMask'
import { accountTypeLabel } from './accountMeta'
import { AccountStatusBadge } from './AccountStatusBadge'


/** One account's drill-in (Scope FR9): holdings for investment accounts, transactions otherwise. */
export default function AccountDetailPage() {
  const { accountId = '' } = useParams()
  const accounts = useAccounts()
  const account = accounts.data?.find((a) => a.id === accountId)
  const title = accounts.data === undefined ? 'Account details' : account ? account.name : 'Account not found'
  return (
    <>
      <Link to="/accounts" className="mb-4 inline-flex items-center gap-1.5 rounded-sm text-sm font-medium text-ink-2 hover:text-ink">
        <ArrowLeft aria-hidden className="size-4" />
        All accounts
      </Link>
      {/* ONE PageHeader for every state (loading, error, not found, loaded): the h1 that route-change
          focus lands on is the same element before and after the data arrives, so focus isn't
          dropped to <body> when the account list finishes loading (WCAG 2.4.3, NFR-UI-001). */}
      <PageHeader
        title={title}
        description={
          account ? (
            <>
              {account.institutionName} · <AccountMask mask={account.mask} /> · {accountTypeLabel(account.type)}
            </>
          ) : undefined
        }
        actions={
          account ? (
            <>
              <AccountStatusBadge status={account.status} />
              <LastUpdated at={account.lastSyncedAt} stale={account.status === 'stale'} />
            </>
          ) : undefined
        }
      />
      <QueryState query={accounts} loading={<PageLoader label="Loading account" />} errorTitle="We couldn’t load this account">
        {(list) => {
          if (!account) return <AccountNotFound />
          const investmentAccounts = list.filter((a) => a.type === 'investment').length
          return <AccountDetail account={account} investmentAccounts={investmentAccounts} />
        }}
      </QueryState>
    </>
  )
}

function AccountNotFound() {
  return (
    <>
      <Card>
        <EmptyState
          icon={<SearchX aria-hidden />}
          title="We couldn’t find that account"
          action={
            <Link to="/accounts" className={buttonClasses('secondary')}>
              Back to accounts
            </Link>
          }
        >
          It may have been unlinked, or the link you followed is out of date.
        </EmptyState>
      </Card>
    </>
  )
}

function AccountDetail({ account, investmentAccounts }: { account: Account; investmentAccounts: number }) {
  const isCredit = account.type === 'credit'
  const isInvestment = account.type === 'investment'
  // NFR-REL-001: a stale account can be retried right here, like on the Dashboard and Accounts pages.
  const refresh = useRefreshAccounts()
  const aggregatorDown = isApiError(refresh.error) && refresh.error.code === 'aggregator_unavailable'
  return (
    <>
      <div className="flex flex-col gap-6">
        {account.status === 'stale' ? (
          <StaleDataBanner
            at={account.lastSyncedAt}
            action={
              <Button variant="secondary" size="sm" loading={refresh.isPending} onClick={() => refresh.mutate()}>
                Try again
              </Button>
            }
          />
        ) : null}
        {refresh.isError && !aggregatorDown ? (
          <Alert tone="bad" title="We couldn’t refresh your accounts">
            {errorMessage(refresh.error)}
          </Alert>
        ) : null}
        {/* Relink needed: "Try again" can't fix it, so point to where it can be fixed instead. */}
        {account.status === 'error' ? (
          <Alert
            tone="bad"
            title="This connection needs attention"
            action={
              <Link to="/accounts" className={buttonClasses('secondary', 'sm')}>
                Go to Accounts
              </Link>
            }
          >
            We can&rsquo;t get new data from {account.institutionName}. Unlink it on the Accounts page, then link it again.
          </Alert>
        ) : null}
        <p role="status" className="sr-only">
          {refresh.isSuccess ? 'Your accounts are up to date.' : ''}
        </p>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <StatTile
            label={isCredit ? 'Amount owed' : isInvestment ? 'Account value' : <Term term="current balance">Current balance</Term>}
            value={<Money cents={account.currentBalanceCents} />}
            footnote={isCredit ? 'Your card’s current balance' : isInvestment ? 'Market value of everything this account holds' : undefined}
          />
          {account.availableBalanceCents !== null ? (
            <StatTile
              label={<Term term="available balance">{isCredit ? 'Available credit' : 'Available balance'}</Term>}
              value={<Money cents={account.availableBalanceCents} />}
              footnote={isCredit ? 'How much more you could charge' : 'What you can spend right now'}
            />
          ) : null}
        </div>

        {isInvestment ? (
          <InvestmentDetail account={account} combinedPerformance={investmentAccounts > 1} />
        ) : (
          <Card>
            <CardHeader
              title="Transactions"
              description="Change a category if we got it wrong."
              action={
                <Link to={`/transactions?accountId=${encodeURIComponent(account.id)}`} className={buttonClasses('ghost', 'sm')}>
                  Search and filter
                </Link>
              }
            />
            <div className="pt-3">
              <TransactionTable key={account.id} query={{ accountId: account.id }} showAccount={false} label={`Transactions for ${account.name}`} />
            </div>
          </Card>
        )}
      </div>
    </>
  )
}

function allocationFor(holdings: Holding[]): AllocationSlice[] {
  const total = holdings.reduce((s, h) => s + h.valueCents, 0)
  return ASSET_CLASSES.map((assetClass) => {
    const valueCents = holdings.filter((h) => h.assetClass === assetClass).reduce((s, h) => s + h.valueCents, 0)
    return { assetClass, valueCents, ratio: total ? valueCents / total : 0 }
  }).filter((s) => s.valueCents > 0)
}

function InvestmentDetail({ account, combinedPerformance }: { account: Account; combinedPerformance: boolean }) {
  const investments = useInvestments()
  return (
    <QueryState query={investments} errorTitle="We couldn’t load your investments">
      {(data) => {
        const holdings = data.holdings.filter((h) => h.accountId === account.id)
        if (holdings.length === 0) {
          return (
            <Card>
              <EmptyState icon={<TrendingUp aria-hidden />} title="No holdings yet">
                When this account holds funds or stocks, they&rsquo;ll show up here.
              </EmptyState>
            </Card>
          )
        }
        return (
          <>
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <PerformanceCard performance={data.performance} combined={combinedPerformance} />
              <AllocationCard holdings={holdings} accountName={account.name} />
            </div>
            <HoldingsTable holdings={holdings} asOf={data.asOf} accountName={account.name} />
          </>
        )
      }}
    </QueryState>
  )
}

function PerformanceCard({ performance, combined }: { performance: Investments['performance']; combined: boolean }) {
  const first = performance[0]
  if (!first) {
    return (
      <Card className="lg:col-span-2">
        <CardHeader title="Value over time" />
        <EmptyState title="No history yet">We&rsquo;ll chart this account&rsquo;s value once we have a few weeks of data.</EmptyState>
      </Card>
    )
  }
  // The API reports performance for the whole portfolio, so say so when there's more than one investment account.
  const scope = combined ? 'All your investment accounts combined' : 'This account’s value'
  return (
    <ChartCard
      className="lg:col-span-2"
      title="Value over time"
      description={`${scope}, weekly since ${formatDate(first.date)}.`}
      table={{
        caption: `${scope}, by week`,
        columns: ['Week of', 'Value'],
        rows: performance.map((p) => [formatDate(p.date), formatMoney(p.valueCents)]),
      }}
    >
      <TrendChart data={performance} label={`${scope}, weekly`} />
    </ChartCard>
  )
}

function AllocationCard({ holdings, accountName }: { holdings: Holding[]; accountName: string }) {
  const slices = allocationFor(holdings)
  return (
    <ChartCard
      title="Allocation"
      description={
        <>
          How this account is split by <Term term="asset class">asset class</Term>.
        </>
      }
      table={{
        caption: `${accountName} allocation by asset class`,
        columns: ['Asset class', 'Share', 'Value'],
        rows: slices.map((s) => [ASSET_CLASS_LABEL[s.assetClass], formatPercent(s.ratio), formatMoney(s.valueCents)]),
      }}
    >
      <AllocationBar slices={slices} />
    </ChartCard>
  )
}

function HoldingsTable({ holdings, asOf, accountName }: { holdings: Holding[]; asOf: string; accountName: string }) {
  const totalValue = holdings.reduce((s, h) => s + h.valueCents, 0)
  const th = 'py-3 pr-4 font-medium whitespace-nowrap'
  return (
    <Card>
      <CardHeader title="Holdings" description={`What this account owns, priced as of ${formatDate(asOf)}.`} />
      <div className="overflow-x-auto pt-3">
        <table className="w-full text-sm">
          <caption className="sr-only">Holdings in {accountName}</caption>
          <thead>
            <tr className="border-b border-line text-left text-ink-2">
              <th scope="col" className={`${th} pl-5`}>
                Symbol
              </th>
              <th scope="col" className={th}>
                Name
              </th>
              <th scope="col" className={th}>
                <Term term="asset class">Asset class</Term>
              </th>
              <th scope="col" className={`${th} text-right`}>
                Quantity
              </th>
              <th scope="col" className={`${th} text-right`}>
                Price
              </th>
              <th scope="col" className={`${th} text-right`}>
                Value
              </th>
              <th scope="col" className={`${th} pr-5 text-right`}>
                <Term term="unrealized gain">Unrealized gain</Term>
              </th>
            </tr>
          </thead>
          <tbody className="tabular">
            {holdings.map((h) => (
                <tr key={h.id} className="border-b border-line">
                  <th scope="row" className="py-3 pr-4 pl-5 text-left font-semibold text-ink">
                    {h.symbol}
                  </th>
                  <td className="min-w-48 py-3 pr-4 text-ink">{h.name}</td>
                  <td className="py-3 pr-4 text-ink-2">{ASSET_CLASS_LABEL[h.assetClass]}</td>
                  <td className="py-3 pr-4 text-right text-ink">{formatQuantity(h.quantity)}</td>
                  <td className="py-3 pr-4 text-right text-ink">
                    <Money cents={h.priceCents} />
                  </td>
                  <td className="py-3 pr-4 text-right font-medium text-ink">
                    <Money cents={h.valueCents} />
                  </td>
                  <td className="py-3 pr-5 text-right whitespace-nowrap text-ink">
                    <UnrealizedGain valueCents={h.valueCents} costBasisCents={h.costBasisCents} />
                  </td>
                </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={5} className="py-3 pr-4 pl-5 text-left font-semibold text-ink">
                Total
              </th>
              <td className="py-3 pr-4 text-right font-semibold text-ink tabular">
                <Money cents={totalValue} />
              </td>
              <td className="pr-5" />
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  )
}

/** value − cost basis, or "—" when the institution doesn't report a cost basis (e.g. cash). */
function UnrealizedGain({ valueCents, costBasisCents }: { valueCents: number; costBasisCents: number | null }) {
  if (costBasisCents === null) {
    return (
      <>
        <span aria-hidden>—</span>
        <span className="sr-only">Not available</span>
      </>
    )
  }
  const gain = valueCents - costBasisCents
  return (
    <>
      <Money cents={gain} tone="signed" />
      {costBasisCents > 0 ? <span className="ml-1 text-ink-3">({formatPercent(gain / costBasisCents, 1)})</span> : null}
    </>
  )
}
