import { Clock, WifiOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { usePreferences } from '@/api/profile'
import type { Account } from '@/api/schemas'
import { formatDateTime, formatRelative } from '@/lib/format'
import { cn } from '@/lib/cn'
import { Alert } from './ui/Alert'
import { buttonClasses } from './ui/buttonClasses'

/** "Updated 5 minutes ago". Always visible next to account data (NFR-REL-001). */
export function LastUpdated({ at, stale = false, className }: { at: string | null | undefined; stale?: boolean; className?: string }) {
  if (!at) return null
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs', stale ? 'font-medium text-warn' : 'text-ink-3', className)}>
      {stale ? <WifiOff aria-hidden className="size-3.5" /> : <Clock aria-hidden className="size-3.5" />}
      <span>
        {stale ? 'Last successful update' : 'Updated'} <time dateTime={at} title={formatDateTime(at)}>{formatRelative(at)}</time>
      </span>
    </span>
  )
}

/**
 * UC-DASH-01 alt 4a: show last-known-good data clearly instead of an error page. Nothing in the
 * app retries on its own, so the copy follows the user's refresh setting (Settings → Data refresh):
 * only "daily" gets a promise of a later check, and "manual" (or not loaded yet) never does.
 * `action` is the page's "Try again" button; without one, the copy says where to refresh instead.
 */
export function StaleDataBanner({ at, action }: { at: string | null | undefined; action?: ReactNode }) {
  const cadence = usePreferences().data?.refreshCadence
  const next =
    cadence === 'daily'
      ? action
        ? 'We’ll check again at your next daily update, or you can try again now.'
        : 'We’ll check again at your next daily update.'
      : action
        ? 'Choose Try again to check your bank now.'
        : 'Press Refresh on the Accounts page to check your bank again.'
  return (
    <Alert tone="warn" title="Showing your last successful update" action={action}>
      We couldn&rsquo;t reach your bank just now, so these numbers are from{' '}
      {at ? <time dateTime={at}>{formatDateTime(at)}</time> : 'your last update'}. Nothing is lost. {next}
    </Alert>
  )
}

/**
 * An account with status "error" means the bank connection itself is broken and the user has to
 * relink it (API contract: Account.status). Waiting or refreshing won't help, so this is its own
 * alert, separate from the temporary-outage StaleDataBanner. Renders nothing when every
 * connection is fine. On the Accounts page itself, pass `onAccountsPage` to drop the link.
 */
export function RelinkNeededBanner({
  accounts,
  onAccountsPage = false,
}: {
  accounts: readonly Pick<Account, 'status' | 'institutionName'>[] | undefined
  onAccountsPage?: boolean
}) {
  const names = [...new Set((accounts ?? []).filter((a) => a.status === 'error').map((a) => a.institutionName))]
  if (!names.length) return null
  const banks = names.length > 2 ? `${names.length} of your banks` : new Intl.ListFormat('en-US', { type: 'conjunction' }).format(names)
  const them = names.length === 1 ? 'it' : 'them'
  const each = names.length === 1 ? 'it' : 'each one'
  return (
    <Alert
      tone="bad"
      title="A connection needs attention"
      action={
        onAccountsPage ? undefined : (
          <Link to="/accounts" className={buttonClasses('secondary', 'sm')}>
            Go to Accounts
          </Link>
        )
      }
    >
      We can&rsquo;t get new data from {banks}, and trying again won&rsquo;t fix it.{' '}
      {onAccountsPage ? `To reconnect, unlink ${each} below, then link it again.` : `Reconnect ${them} on the Accounts page: unlink ${each}, then link it again.`}
    </Alert>
  )
}
