import { MessageCircle, Printer, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { usePlan } from '@/api/insights'
import { useAssistant } from '@/app/layout/assistantContext'
import { QueryState } from '@/components/QueryState'
import { Button } from '@/components/ui/Button'
import { PageLoader } from '@/components/ui/Feedback'
import { PageHeader } from '@/components/ui/PageHeader'
import { type PlanRunStatus, usePlanGeneration } from '@/hooks/usePlanGeneration'
import { APP_NAME } from '@/lib/constants'
import { formatDate } from '@/lib/format'
import { GeneratingPanel } from './GeneratingPanel'
import { PlanEmptyState } from './PlanEmptyState'
import { PlanErrorAlert } from './PlanErrorAlert'
import { PlanView } from './PlanView'

/** FR13: shown only on paper / PDF, where the app chrome is hidden. */
function PrintHeader() {
  const [printedAt, setPrintedAt] = useState(() => new Date())
  useEffect(() => {
    // beforeprint fires inside window.print(), before the page is laid out for printing. Commit the
    // new date synchronously; a normal (batched) update would land after the snapshot was taken.
    const onBeforePrint = () => flushSync(() => setPrintedAt(new Date()))
    window.addEventListener('beforeprint', onBeforePrint)
    return () => window.removeEventListener('beforeprint', onBeforePrint)
  }, [])
  return (
    <div className="mb-6 hidden border-b border-line pb-4 print:block">
      <p className="text-lg font-semibold text-ink">{APP_NAME}</p>
      <p className="text-sm text-ink-2">
        Financial plan · Printed <time dateTime={printedAt.toISOString()}>{formatDate(printedAt)}</time>
      </p>
    </div>
  )
}

/** Focus is "lost" when it fell back to the page body, or sits on a control that a run disabled. */
function focusIsLost(): boolean {
  const active = document.activeElement
  return !active || active === document.body || active.matches(':disabled')
}

/** What the always-present status region says, so the start and end of a run are announced reliably. */
const RUN_ANNOUNCEMENT: Record<PlanRunStatus, string> = {
  idle: '',
  pending: 'Analyzing your accounts… This usually takes a few seconds.',
  success: 'Your new plan is ready.',
  // Failures are announced by the error alert itself (role="alert").
  error: '',
}

/**
 * The AI financial plan (Charter G-02, F-03, OBJ-03, SC-03; Scope FR10–FR14, §7 guardrails).
 * Generation can take up to 15 s at p95 (NFR-PERF-001), so progress is shown and the previous
 * plan stays readable while a new one is built.
 */
export default function InsightsPage() {
  const plan = usePlan()
  const run = usePlanGeneration()
  const { openAssistant } = useAssistant()
  const articleRef = useRef<HTMLElement>(null)
  const progressRef = useRef<HTMLDivElement>(null)
  const errorRef = useRef<HTMLDivElement>(null)
  const hasPlan = Boolean(plan.data)
  const generating = run.status === 'pending'

  // The control that starts a run (Generate, an alert's Retry, or Regenerate, which disables) goes away
  // while it runs. Focus follows the run, so keyboard users don't drop back to the top of the page:
  // the progress panel, then the error alert or the new plan. Only changes seen on this visit count.
  const runKey = `${run.runId ?? 0}:${run.status}`
  const handledRunKey = useRef(runKey)
  useEffect(() => {
    if (handledRunKey.current === runKey) return
    handledRunKey.current = runKey
    if (!focusIsLost()) return
    const target = run.status === 'pending' ? progressRef : run.status === 'error' ? errorRef : run.status === 'success' ? articleRef : null
    target?.current?.focus()
  }, [runKey, run.status])

  return (
    <div>
      {hasPlan ? <PrintHeader /> : null}

      <PageHeader
        title="Your financial plan"
        description="A short, plain-language plan built only from your linked accounts. It’s educational, not licensed financial advice."
        actions={
          hasPlan ? (
            <div className="no-print flex flex-wrap items-center gap-2">
              <Button variant="secondary" icon={<RefreshCw aria-hidden className="size-4" />} loading={generating} onClick={run.start}>
                Regenerate
              </Button>
              {/* FR13: the browser's print dialog offers "Save as PDF"; print styles hide the app chrome. */}
              <Button variant="secondary" icon={<Printer aria-hidden className="size-4" />} onClick={() => window.print()}>
                Download PDF
              </Button>
              <Button icon={<MessageCircle aria-hidden className="size-4" />} onClick={() => openAssistant('About my plan: ')}>
                Ask a follow-up
              </Button>
            </div>
          ) : undefined
        }
      />

      <p role="status" className="sr-only">
        {RUN_ANNOUNCEMENT[run.status]}
      </p>

      <QueryState query={plan} loading={<PageLoader label="Loading your plan" />} errorTitle="We couldn’t load your plan">
        {(current) => (
          <div className="flex flex-col gap-6">
            {run.status === 'error' ? (
              <div ref={errorRef} tabIndex={-1} className="no-print max-w-3xl rounded-lg">
                <PlanErrorAlert error={run.error} onRetry={run.start} hasPlan={current !== null} />
              </div>
            ) : null}
            {generating ? (
              <GeneratingPanel
                key={run.runId}
                ref={progressRef}
                startedAt={run.startedAt}
                keepingPrevious={current !== null}
                className="no-print max-w-3xl"
              />
            ) : null}
            {current ? (
              <PlanView ref={articleRef} plan={current} busy={generating} />
            ) : generating ? null : (
              // While an error alert is showing, its own action (Retry / Link an account) is the next step.
              <PlanEmptyState onGenerate={run.start} showAction={run.status !== 'error'} />
            )}
          </div>
        )}
      </QueryState>
    </div>
  )
}
