import { CircleAlert, CircleCheck, TriangleAlert } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { Account } from '@/api/schemas'
import { Badge, type Tone } from '@/components/ui/Badge'

const STATUS: Record<Account['status'], { tone: Tone; label: string; Icon: LucideIcon }> = {
  ok: { tone: 'good', label: 'Up to date', Icon: CircleCheck },
  // NFR-REL-001: the last refresh failed, so the numbers are last-known-good.
  stale: { tone: 'warn', label: 'Out of date', Icon: TriangleAlert },
  error: { tone: 'bad', label: 'Reconnect needed', Icon: CircleAlert },
}

/** Connection status as icon + text, never color alone (NFR-UI-001). */
export function AccountStatusBadge({ status, className }: { status: Account['status']; className?: string }) {
  const { tone, label, Icon } = STATUS[status]
  return (
    <Badge tone={tone} icon={<Icon aria-hidden className="size-3.5" />} className={className}>
      {label}
    </Badge>
  )
}
