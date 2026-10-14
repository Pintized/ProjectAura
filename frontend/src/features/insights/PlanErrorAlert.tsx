import { Link2, RefreshCw } from 'lucide-react'
import { Link } from 'react-router'
import { errorMessage, isApiError } from '@/api/http'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { buttonClasses } from '@/components/ui/buttonClasses'

/**
 * Explains why plan generation failed and offers the one action that can fix it. Actions sit
 * below the message (not beside it) so the copy stays readable at 360px.
 */
export function PlanErrorAlert({ error, onRetry, hasPlan }: { error: unknown; onRetry: () => void; hasPlan: boolean }) {
  const keptNote = hasPlan ? ' Your previous plan is still shown below.' : ''

  // 409: the plan reasons only from linked-account data (Scope §7), so there is nothing to analyze yet.
  if (isApiError(error) && error.code === 'no_accounts') {
    return (
      <Alert tone="warn" title="Link an account first">
        <p>Your plan is built only from your linked-account data, so it needs at least one account to work from.</p>
        <Link to="/accounts" className={buttonClasses('secondary', 'sm', 'mt-3')}>
          <Link2 aria-hidden className="size-4" />
          Link an account
        </Link>
      </Alert>
    )
  }

  // 503: AI outage (UC-LLM-01 alt 3a). Nothing was changed, and retrying later usually works.
  const llmDown = isApiError(error) && error.code === 'llm_unavailable'
  return (
    <Alert tone="bad" title={llmDown ? 'The AI planner is temporarily unavailable' : 'We couldn’t create your plan'}>
      <p>
        {errorMessage(error)}
        {llmDown ? ' Your account data is unaffected.' : ''}
        {keptNote}
      </p>
      <Button variant="secondary" size="sm" className="mt-3" icon={<RefreshCw aria-hidden className="size-4" />} onClick={onRetry}>
        {llmDown ? 'Retry' : 'Try again'}
      </Button>
    </Alert>
  )
}
