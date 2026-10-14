import { BellOff, PiggyBank, Plus } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useAccounts, useRefreshAccounts } from '@/api/accounts'
import { useBudgets } from '@/api/budgets'
import { errorMessage, isApiError } from '@/api/http'
import { usePreferences } from '@/api/profile'
import type { BudgetStatus } from '@/api/schemas'
import { useSummary } from '@/api/summary'
import { categoryLabel } from '@/components/categoryMeta'
import { RelinkNeededBanner, StaleDataBanner } from '@/components/LastUpdated'
import { QueryState } from '@/components/QueryState'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { EmptyState, Skeleton } from '@/components/ui/Feedback'
import { PageHeader } from '@/components/ui/PageHeader'
import { BUDGET_ALERT_THRESHOLD } from '@/lib/constants'
import { formatMoney, formatMonth, formatPercent } from '@/lib/format'
import { BudgetCard, type BudgetTipMode } from './BudgetCard'
import { BudgetTotals } from './BudgetTotals'
import { availableCategories, currentMonthKey, sortBySeverity } from './budgetForm'
import { CreateBudgetDialog, type CreateBudgetPrefill } from './CreateBudgetDialog'
import { DeleteBudgetDialog } from './DeleteBudgetDialog'
import { EditBudgetDialog } from './EditBudgetDialog'
import { SuggestedBudgets } from './SuggestedBudgets'

type DialogState =
  | { kind: 'create'; prefill?: CreateBudgetPrefill }
  | { kind: 'edit'; budget: BudgetStatus }
  | { kind: 'delete'; budget: BudgetStatus }
  | null

const ALERT_PERCENT = formatPercent(BUDGET_ALERT_THRESHOLD)

function BudgetsLoading() {
  return (
    <div className="flex flex-col gap-8">
      <span role="status" className="sr-only">
        Loading budgets…
      </span>
      <div className="grid gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-28" />
        ))}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-52" />
        ))}
      </div>
    </div>
  )
}

/** Shown when the user turned budget alerts off in Settings (UC-BUD-01 is opt-out). */
function AlertsOffNote() {
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-line bg-surface px-4 py-3 text-sm text-ink-2">
      <BellOff aria-hidden className="size-4 shrink-0 text-ink-3" />
      <span>Budget alerts are off, so tips for budgets near their limit are hidden.</span>
      {/* Underlined at rest: the link must not rely on color alone to stand out from the text (NFR-ACC-001). */}
      <Link to="/settings" className="font-medium text-accent underline underline-offset-2">
        Turn alerts on in Settings
      </Link>
    </p>
  )
}

/**
 * UC-BUD-01 Set a category budget and get early warnings (main flow + alt flow 2a),
 * FR-BUD-003, DATA-BUD, Scope FR15/FR16. Spent/ratio/level and the AI tip come from the
 * server. This page only presents them and manages budgets; it never moves money.
 */
export default function BudgetsPage() {
  const budgets = useBudgets()
  const preferences = usePreferences()
  const summary = useSummary('30d')
  const accounts = useAccounts()
  const refresh = useRefreshAccounts()
  const [dialog, setDialog] = useState<DialogState>(null)
  const [announcement, setAnnouncement] = useState('')
  const [focusCheck, setFocusCheck] = useState(0)
  const listHeadingRef = useRef<HTMLHeadingElement>(null)
  const listHeadingId = useId()

  const month = budgets.data?.month ?? currentMonthKey()
  const budgeted = useMemo(() => (budgets.data?.items ?? []).map((b) => b.category), [budgets.data])
  // Tips wait for preferences, so someone who turned alerts off never sees one flash in. If
  // preferences fail to load, fall back to the server default (alerts on).
  const prefs = preferences.data
  const tips: BudgetTipMode = prefs ? (prefs.budgetAlertsEnabled ? 'show' : 'hide') : preferences.isError ? 'show' : 'pending'
  const alertsOff = prefs?.budgetAlertsEnabled === false

  // NFR-REL-001 / UC-DASH-01 alt 4a. summary.stale also counts accounts that need relinking
  // (status "error"), which get their own alert because "try again" can't fix them. Wait for the
  // account list so the wrong banner never flashes in; if it fails, trust the summary flag.
  const accountList = accounts.data
  const needsRelink = accountList?.some((a) => a.status === 'error') ?? false
  const anyStale = accountList?.some((a) => a.status === 'stale') ?? false
  const aggregatorDown = isApiError(refresh.error) && refresh.error.code === 'aggregator_unavailable'
  const summaryStale = summary.data?.stale === true
  const showStale = aggregatorDown || (summaryStale && (anyStale || (accountList ? !needsRelink : accounts.isError)))
  const refreshFailed = refresh.isError && !aggregatorDown
  const retry = () => refresh.mutate(undefined, { onSuccess: () => setAnnouncement('Your accounts are up to date.') })

  // Focus management (NFR-UI-001). The dialogs focus their first field on open, so we remember
  // the control that opened them and return focus there on close. If that control is gone (a
  // deleted card, or a suggestion that was just used), focus lands on the budget list instead
  // of being dropped on <body>. Runs after Radix's own focus restore (a 0ms timer on unmount).
  const returnFocusRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!focusCheck) return
    const timer = window.setTimeout(() => {
      const opener = returnFocusRef.current
      if (opener?.isConnected) opener.focus()
      else listHeadingRef.current?.focus()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [focusCheck])

  const openDialog = (next: NonNullable<DialogState>) => {
    returnFocusRef.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null
    setDialog(next)
  }
  const closeDialog = () => {
    setDialog(null)
    setFocusCheck((n) => n + 1)
  }
  const finish = (message: string) => {
    closeDialog()
    setAnnouncement(message)
  }
  const openCreate = (prefill?: CreateBudgetPrefill) => openDialog({ kind: 'create', prefill })

  return (
    <>
      <PageHeader
        title="Budgets"
        description={`Monthly spending limits for ${formatMonth(month)}. We’ll give you a heads-up when a category reaches ${ALERT_PERCENT} of its limit.`}
        actions={
          <Button icon={<Plus aria-hidden className="size-4" />} onClick={() => openCreate()} disabled={!budgets.data}>
            New budget
          </Button>
        }
      />
      {/* Polite announcement of create/edit/delete results (NFR-UI-002). */}
      <p role="status" className="sr-only">
        {announcement}
      </p>

      <QueryState query={budgets} loading={<BudgetsLoading />} errorTitle="We couldn’t load your budgets">
        {(data) => (
          <div className="flex flex-col gap-8">
            <RelinkNeededBanner accounts={accountList} />
            {showStale ? (
              <StaleDataBanner
                at={summary.data?.lastSyncedAt}
                action={
                  <Button variant="secondary" size="sm" loading={refresh.isPending} onClick={retry}>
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
            {alertsOff && data.items.length > 0 ? <AlertsOffNote /> : null}
            {data.items.length > 0 ? <BudgetTotals items={data.items} month={data.month} /> : null}

            <section aria-labelledby={listHeadingId} className="flex flex-col gap-4">
              <h2 id={listHeadingId} ref={listHeadingRef} tabIndex={-1} className="text-lg font-semibold text-ink">
                Your budgets
              </h2>
              {data.items.length > 0 ? (
                <ul className="grid gap-4 md:grid-cols-2">
                  {sortBySeverity(data.items).map((budget) => (
                    <li key={budget.id}>
                      <BudgetCard
                        budget={budget}
                        tips={tips}
                        onEdit={() => openDialog({ kind: 'edit', budget })}
                        onDelete={() => openDialog({ kind: 'delete', budget })}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <Card>
                  <EmptyState
                    icon={<PiggyBank aria-hidden />}
                    title="No budgets yet"
                    action={
                      <Button icon={<Plus aria-hidden className="size-4" />} onClick={() => openCreate()}>
                        Create your first budget
                      </Button>
                    }
                  >
                    <p>
                      A budget is a monthly spending limit for one category, like groceries or dining out. When your spending reaches{' '}
                      {ALERT_PERCENT} of a limit, we’ll flag it early and suggest a way to stay on track.
                    </p>
                    <p className="mt-2">Budgets only track spending. They never block purchases or move money.</p>
                  </EmptyState>
                </Card>
              )}
            </section>

            <SuggestedBudgets budgeted={budgeted} onCreate={(category, limitCents) => openCreate({ category, limitCents })} />
          </div>
        )}
      </QueryState>

      {dialog?.kind === 'create' ? (
        <CreateBudgetDialog
          available={availableCategories(budgeted)}
          prefill={dialog.prefill}
          onClose={closeDialog}
          onCreated={(budget) => finish(`${categoryLabel(budget.category)} budget created.`)}
        />
      ) : null}
      {dialog?.kind === 'edit' ? (
        <EditBudgetDialog
          budget={dialog.budget}
          onClose={closeDialog}
          onSaved={(budget) => finish(`${categoryLabel(budget.category)} limit is now ${formatMoney(budget.limitCents)}.`)}
        />
      ) : null}
      {dialog?.kind === 'delete' ? (
        <DeleteBudgetDialog
          budget={dialog.budget}
          onClose={closeDialog}
          onDeleted={(alreadyGone) => {
            const label = categoryLabel(dialog.budget.category)
            finish(alreadyGone ? `The ${label} budget had already been deleted.` : `${label} budget deleted.`)
          }}
        />
      ) : null}
    </>
  )
}
