import { ChevronRight, Landmark, Plus, RefreshCw, ShieldCheck, Unlink } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useAccounts, useRefreshAccounts } from '@/api/accounts'
import { errorMessage, isApiError } from '@/api/http'
import type { Account } from '@/api/schemas'
import { LastUpdated, RelinkNeededBanner, StaleDataBanner } from '@/components/LastUpdated'
import { Money } from '@/components/Money'
import { QueryState } from '@/components/QueryState'
import { Term } from '@/components/Term'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { EmptyState, Skeleton } from '@/components/ui/Feedback'
import { PageHeader } from '@/components/ui/PageHeader'
import { ACCOUNT_TYPE_META, type InstitutionGroup, accountTotals, groupByInstitution, oldestSync } from './accountMeta'
import { AccountStatusBadge } from './AccountStatusBadge'
import { useLinkLauncher } from './link/useLinkLauncher'
import { UnlinkInstitutionDialog } from './UnlinkInstitutionDialog'

/** Accounts: link, refresh, and unlink institutions (UC-DASH-01; INT-001; Scope FR1, FR4). */
export default function AccountsPage() {
  const accounts = useAccounts()
  const refresh = useRefreshAccounts()
  const [params, setParams] = useSearchParams()
  const welcome = params.get('welcome') === '1'
  const [unlinkId, setUnlinkId] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ message: string; focus: boolean } | null>(null)
  const noticeRef = useRef<HTMLDivElement>(null)

  const link = useLinkLauncher({
    // The dialog's success step has focus. On close the launcher returns focus to the button that
    // opened it, or to this notice when that button is gone (the empty state's CTA is replaced by the new accounts).
    fallbackFocusRef: noticeRef,
    onLinked: (_linked, institutionName) => {
      setNotice({ message: `${institutionName} is linked. Its balances and transactions now appear across Aura Economics.`, focus: false })
      // The welcome note asks for a first account; it's done its job once one is linked.
      if (welcome) {
        setParams(
          (prev) => {
            const next = new URLSearchParams(prev)
            next.delete('welcome')
            return next
          },
          { replace: true },
        )
      }
    },
  })

  // After unlinking, the institution's card (and the button that opened the dialog) is gone,
  // so move focus to the confirmation instead of letting it fall to the page body.
  useEffect(() => {
    if (notice?.focus) noticeRef.current?.focus()
  }, [notice])

  const items = accounts.data ?? []
  const groups = groupByInstitution(items)
  // Rebuilt from the live list on every render, so the unlink dialog (and a retry after a partial
  // failure) only ever covers accounts that are still linked.
  const unlinkGroup = groups.find((g) => g.institutionId === unlinkId) ?? null
  if (unlinkId !== null && unlinkGroup === null && accounts.data !== undefined) setUnlinkId(null) // nothing left to unlink
  const syncedAt = oldestSync(items)
  const anyStale = items.some((a) => a.status === 'stale')
  // "error" means relink needed: its numbers are last-known-good too, but it gets its own alert below.
  const needsRelink = items.some((a) => a.status === 'error')
  const aggregatorDown = isApiError(refresh.error) && refresh.error.code === 'aggregator_unavailable'
  const startRefresh = () => {
    setNotice(null)
    refresh.mutate()
  }

  return (
    <>
      <PageHeader
        title="Accounts"
        description="The banks and cards you’ve linked. Aura Economics reads your balances and transactions; it never moves money."
        actions={
          <>
            {items.length ? <LastUpdated at={syncedAt} stale={anyStale || needsRelink} /> : null}
            <Button variant="secondary" icon={<RefreshCw aria-hidden className="size-4" />} loading={refresh.isPending} disabled={!items.length} onClick={startRefresh}>
              Refresh
            </Button>
            <Button icon={<Plus aria-hidden className="size-4" />} onClick={link.open}>
              Link institution
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-6">
        {welcome ? (
          <Alert tone="good" title="You’re all set!">
            Link your first account to fill in your dashboard.
          </Alert>
        ) : null}
        {notice ? (
          <div ref={noticeRef} tabIndex={-1} className="rounded-lg outline-none">
            <Alert tone="good">{notice.message}</Alert>
          </div>
        ) : null}
        {/* A broken connection that only relinking fixes, kept apart from the temporary outage below. */}
        <RelinkNeededBanner accounts={items} onAccountsPage />
        {/* UC-DASH-01 alt 4a / NFR-REL-001: keep showing last-known-good data, clearly labeled. */}
        {(aggregatorDown || anyStale) && items.length ? (
          <StaleDataBanner
            at={syncedAt}
            action={
              <Button variant="secondary" size="sm" loading={refresh.isPending} onClick={startRefresh}>
                Try again
              </Button>
            }
          />
        ) : null}
        {refresh.isError && !aggregatorDown ? (
          <Alert tone="bad" title="Couldn’t refresh your accounts">
            {errorMessage(refresh.error)}
          </Alert>
        ) : null}

        <QueryState query={accounts} loading={<AccountsSkeleton />} errorTitle="We couldn’t load your accounts">
          {(list) =>
            list.length === 0 ? (
              <Card>
                <EmptyState
                  icon={<Landmark aria-hidden />}
                  title="No accounts linked yet"
                  action={
                    <Button icon={<Plus aria-hidden className="size-4" />} onClick={link.open}>
                      Link your first account
                    </Button>
                  }
                >
                  Link a bank to see your balances, spending, and investments in one place. It takes about a minute.
                </EmptyState>
              </Card>
            ) : (
              <>
                <Totals accounts={list} />
                {groups.map((group) => (
                  <InstitutionCard key={group.institutionId} group={group} onUnlink={() => setUnlinkId(group.institutionId)} />
                ))}
              </>
            )
          }
        </QueryState>

        <ReadOnlyExplainer />
      </div>

      <p role="status" className="sr-only">
        {refresh.isSuccess ? 'Your accounts are up to date.' : ''}
      </p>
      <UnlinkInstitutionDialog
        group={unlinkGroup}
        onClose={() => setUnlinkId(null)}
        onUnlinked={(name) => setNotice({ message: `${name} was unlinked. Its accounts and imported data were removed from Aura Economics.`, focus: true })}
      />
      {link.element}
    </>
  )
}

function Totals({ accounts }: { accounts: Account[] }) {
  const totals = accountTotals(accounts)
  const items = [
    { label: 'Cash', hint: 'Checking and savings', cents: totals.cashCents },
    { label: 'Investments', hint: 'Current market value', cents: totals.investmentsCents },
    { label: 'Credit cards', hint: 'Balance owed', cents: totals.owedCents },
  ]
  return (
    <Card>
      <CardHeader title="Totals" description={`Across ${accounts.length} linked ${accounts.length === 1 ? 'account' : 'accounts'}`} />
      <CardBody>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-5 md:grid-cols-4">
          {items.map((item) => (
            <div key={item.label}>
              <dt className="text-sm text-ink-2">{item.label}</dt>
              <dd className="mt-0.5 text-xl font-semibold text-ink tabular">
                <Money cents={item.cents} />
              </dd>
              <dd className="text-xs text-ink-3">{item.hint}</dd>
            </div>
          ))}
          <div>
            <dt className="text-sm text-ink-2">
              <Term term="net worth">Net worth</Term>
            </dt>
            <dd className="mt-0.5 text-xl font-semibold text-ink tabular">
              <Money cents={totals.netCents} />
            </dd>
            <dd className="text-xs text-ink-3">What you have minus what you owe</dd>
          </div>
        </dl>
      </CardBody>
    </Card>
  )
}

function InstitutionCard({ group, onUnlink }: { group: InstitutionGroup; onUnlink: () => void }) {
  const count = group.accounts.length
  return (
    <Card>
      <CardHeader
        title={group.institutionName}
        description={`${count} ${count === 1 ? 'account' : 'accounts'} · Linked through Plaid`}
        action={
          <Button variant="secondary" size="sm" icon={<Unlink aria-hidden className="size-4" />} onClick={onUnlink}>
            Unlink <span className="sr-only">{group.institutionName}</span>
          </Button>
        }
      />
      <CardBody>
        <ul aria-label={`${group.institutionName} accounts`} className="divide-y divide-line">
          {group.accounts.map((account) => (
            <AccountRow key={account.id} account={account} />
          ))}
        </ul>
      </CardBody>
    </Card>
  )
}

function AccountRow({ account }: { account: Account }) {
  const { label, Icon } = ACCOUNT_TYPE_META[account.type]
  const isCredit = account.type === 'credit'
  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:gap-6">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-2 text-ink-2">
          <Icon className="size-5" />
        </span>
        <div className="min-w-0">
          <Link to={`/accounts/${encodeURIComponent(account.id)}`} className="group inline-flex items-center gap-1 rounded-sm font-medium text-ink hover:text-accent">
            {account.name} <span className="sr-only">ending in {account.mask}</span>
            <ChevronRight aria-hidden className="size-4 text-ink-3 group-hover:text-accent" />
          </Link>
          <p className="text-sm text-ink-2">
            <span aria-hidden>••{account.mask}</span> · {label}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 pl-13 sm:contents">
        <AccountStatusBadge status={account.status} />
        <dl className="text-right sm:min-w-40">
          <div>
            <dt className="sr-only">{isCredit ? 'Balance owed' : 'Current balance'}</dt>
            <dd className="text-lg font-semibold text-ink tabular">
              <Money cents={account.currentBalanceCents} />
              {isCredit ? <span className="ml-1 text-sm font-normal text-ink-2">owed</span> : null}
            </dd>
          </div>
          {account.availableBalanceCents !== null ? (
            <div className="flex justify-end gap-1 text-sm text-ink-2">
              <dt>
                <Term term="available balance">{isCredit ? 'Available credit' : 'Available'}</Term>
              </dt>
              <dd className="tabular">
                <Money cents={account.availableBalanceCents} />
              </dd>
            </div>
          ) : null}
        </dl>
      </div>
    </li>
  )
}

/** Scope NFR1 / R-02: Plaid handles the bank login; Aura Economics never sees or stores bank passwords. */
function ReadOnlyExplainer() {
  return (
    <Card>
      <CardBody className="flex gap-4">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
          <ShieldCheck className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-ink">How linking keeps you safe</h2>
          <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5 text-sm text-ink-2">
            <li>Plaid, a bank-data service used by many finance apps, handles the bank sign-in.</li>
            <li>Aura Economics never sees or stores your bank username or password.</li>
            <li>
              We only get <Term term="read-only access">read-only access</Term>: we can see balances and transactions, but we can&rsquo;t move money, pay bills,
              or place trades.
            </li>
            <li>Unlinking removes that bank&rsquo;s data from Aura Economics. The bank account itself is unaffected.</li>
          </ul>
        </div>
      </CardBody>
    </Card>
  )
}

function AccountsSkeleton() {
  return (
    <div role="status" aria-label="Loading your accounts" className="flex flex-col gap-6">
      <Skeleton className="h-32 w-full rounded-xl" />
      <Skeleton className="h-56 w-full rounded-xl" />
    </div>
  )
}
