import { CircleCheck } from 'lucide-react'
import { type ReactNode, useEffect, useRef } from 'react'
import type { Account } from '@/api/schemas'
import { Money } from '@/components/Money'
import { Button } from '@/components/ui/Button'
import { ACCOUNT_TYPE_META, accountTypeLabel } from '../accountMeta'
import { AccountMask } from '../AccountMask'

/** Pieces shared by the simulated sandbox dialog (mock mode) and the real Plaid Link dialog. */

/** Each step's heading takes focus when it appears, so keyboard and screen-reader users follow along. */
export function StepHeading({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return (
    <h3 ref={ref} tabIndex={-1} className="text-base font-semibold text-ink outline-none">
      {children}
    </h3>
  )
}

export function StepActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap justify-end gap-2 pt-2">{children}</div>
}

export function LinkSuccess({ institutionName, accounts, onDone }: { institutionName: string; accounts: Account[]; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <CircleCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-good" />
        <div>
          <StepHeading>{institutionName} is linked</StepHeading>
          <p className="mt-1 text-sm text-ink-2">
            We added {accounts.length === 1 ? 'this account' : `these ${accounts.length} accounts`} with read-only access. You can unlink them any time.
          </p>
        </div>
      </div>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {accounts.map((account) => {
          const { Icon } = ACCOUNT_TYPE_META[account.type]
          return (
            <li key={account.id} className="flex items-center gap-3 px-4 py-3 text-sm">
              <Icon aria-hidden className="size-4 shrink-0 text-ink-3" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-ink">{account.name}</span>
                <span className="block text-ink-2">
                  <AccountMask mask={account.mask} /> · {accountTypeLabel(account.type)}
                </span>
              </span>
              <span className="text-right text-ink tabular">
                <Money cents={account.currentBalanceCents} />
                {account.type === 'credit' ? <span className="text-ink-2"> owed</span> : null}
              </span>
            </li>
          )
        })}
      </ul>
      <StepActions>
        <Button onClick={onDone}>Done</Button>
      </StepActions>
    </div>
  )
}
