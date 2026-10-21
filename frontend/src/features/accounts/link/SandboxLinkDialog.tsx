import { zodResolver } from '@hookform/resolvers/zod'
import { ChevronRight, CircleCheck, Info, Landmark, Lock, TriangleAlert } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { useCreateLinkToken, useExchangePublicToken } from '@/api/accounts'
import { errorMessage, isApiError } from '@/api/http'
import { MOCK_INSTITUTIONS, type MockInstitution, SANDBOX_PASSWORD, SANDBOX_USERNAME } from '@/api/mock/institutions'
import type { Account } from '@/api/schemas'
import { Money } from '@/components/Money'
import { Term } from '@/components/Term'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Spinner } from '@/components/ui/Feedback'
import { Field, Input } from '@/components/ui/Field'
import { cn } from '@/lib/cn'
import { ACCOUNT_TYPE_META, accountTypeLabel } from '../accountMeta'
import { AccountMask } from '../AccountMask'

export const SANDBOX_DIALOG_TITLE = 'Connect with Plaid Sandbox (simulated)'

const CredentialsSchema = z.object({
  username: z.string().trim().min(1, 'Enter the username'),
  password: z.string().min(1, 'Enter the password'),
})
type Credentials = z.infer<typeof CredentialsSchema>

type Step =
  | { name: 'choose' }
  | { name: 'credentials'; institution: MockInstitution }
  | { name: 'failed'; institution: MockInstitution }
  | { name: 'exchange'; institution: MockInstitution }

export interface SandboxLinkDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onLinked?: (accounts: Account[], institutionName: string) => void
}

/** Plaid's public tokens look like "public-sandbox-<uuid>" in the sandbox environment. */
function sandboxPublicToken(): string {
  const id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return `public-sandbox-${id}`
}

/**
 * A stand-in for Plaid Link in mock mode (UC-DASH-01 steps 1–4). It walks through the same
 * steps the real widget does, so the demo shows the actual flow:
 *   1. get a link token from our backend, 2. pick a bank, 3. sign in to the bank (inside "Plaid"),
 *   4. exchange the resulting public token with our backend, which returns the new accounts.
 */
export function SandboxLinkDialog({ open, onOpenChange, onLinked }: SandboxLinkDialogProps) {
  const linkToken = useCreateLinkToken()
  const exchange = useExchangePublicToken()
  const [step, setStep] = useState<Step>({ name: 'choose' })
  const { mutate: createLinkToken } = linkToken
  const started = useRef(false)

  // Step 1: as soon as the dialog opens, ask our backend for a short-lived link token.
  useEffect(() => {
    if (!open || started.current) return
    started.current = true
    createLinkToken()
  }, [open, createLinkToken])

  const chooseAnother = () => {
    exchange.reset()
    setStep({ name: 'choose' })
  }

  // Step 4. NFR1 / R-02: ONLY the public token and the institution's id/name go to our API.
  const grantAccess = (institution: MockInstitution) => {
    setStep({ name: 'exchange', institution })
    exchange.mutate(
      { publicToken: sandboxPublicToken(), institutionId: institution.id, institutionName: institution.name },
      { onSuccess: ({ accounts }) => onLinked?.(accounts, institution.name) },
    )
  }

  let body: ReactNode
  if (linkToken.isError) {
    body = (
      <div className="flex flex-col gap-4">
        <Alert tone="bad" title="We couldn’t start a secure connection">
          {errorMessage(linkToken.error)} Nothing was linked.
        </Alert>
        <StepActions>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button onClick={() => linkToken.mutate()}>Try again</Button>
        </StepActions>
      </div>
    )
  } else if (!linkToken.isSuccess) {
    body = (
      <div className="flex justify-center py-8">
        <Spinner label="Connecting securely" />
      </div>
    )
  } else if (step.name === 'choose') {
    body = <ChooseInstitution onChoose={(institution) => setStep({ name: 'credentials', institution })} />
  } else if (step.name === 'credentials') {
    const { institution } = step
    body = (
      <BankSignIn
        institution={institution}
        onAccepted={() => grantAccess(institution)}
        onRejected={() => setStep({ name: 'failed', institution })}
        onBack={chooseAnother}
      />
    )
  } else if (step.name === 'failed') {
    const { institution } = step
    // UC-DASH-01 alt 3a: nothing was sent to our backend, so nothing was linked.
    body = (
      <div className="flex flex-col gap-4">
        <StepHeading>Linking failed</StepHeading>
        <Alert tone="bad">
          The bank didn&rsquo;t accept those credentials. Nothing was linked. In the sandbox, use the test username and password shown on the sign-in step.
        </Alert>
        <StepActions>
          <Button variant="secondary" onClick={chooseAnother}>
            Choose a different bank
          </Button>
          <Button onClick={() => setStep({ name: 'credentials', institution })}>Try again</Button>
        </StepActions>
      </div>
    )
  } else if (exchange.isSuccess) {
    body = <LinkSuccess institution={step.institution} accounts={exchange.data.accounts} onDone={() => onOpenChange(false)} />
  } else if (exchange.isError) {
    body = <ExchangeError institution={step.institution} error={exchange.error} onRetry={() => grantAccess(step.institution)} onChooseAnother={chooseAnother} onClose={() => onOpenChange(false)} />
  } else {
    body = (
      <div className="flex flex-col items-center gap-2 py-8 text-center">
        <Spinner label="Granting read-only access" />
        <p className="max-w-sm text-sm text-ink-2">Plaid is sharing balances and transactions from {step.institution.name}. This usually takes a few seconds.</p>
      </div>
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Don't abandon an exchange midway; the result is about to arrive.
        if (!next && exchange.isPending) return
        onOpenChange(next)
      }}
      title={SANDBOX_DIALOG_TITLE}
      description="Plaid connects your bank to Aura Economics. This demo uses Plaid’s test banks and fabricated data."
      hideClose={exchange.isPending}
    >
      {body}
    </Dialog>
  )
}

/** Each step's heading takes focus when it appears, so keyboard and screen-reader users follow along. */
function StepHeading({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return (
    <h3 ref={ref} tabIndex={-1} className="text-base font-semibold text-ink outline-none">
      {children}
    </h3>
  )
}

function StepActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap justify-end gap-2 pt-2">{children}</div>
}

function Note({ tone, icon, title, children }: { tone: 'info' | 'warn'; icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className={cn('flex gap-3 rounded-lg px-4 py-3 text-sm', tone === 'info' ? 'bg-info-soft text-info' : 'bg-warn-soft text-warn')}>
      <span className="mt-0.5 shrink-0 [&_svg]:size-4">{icon}</span>
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        <div className="text-ink-2">{children}</div>
      </div>
    </div>
  )
}

function ChooseInstitution({ onChoose }: { onChoose: (institution: MockInstitution) => void }) {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <StepHeading>Choose your bank</StepHeading>
        <p className="mt-1 text-sm text-ink-2">These are Plaid&rsquo;s test banks. Each one adds a set of made-up accounts.</p>
      </div>
      <ul className="flex flex-col gap-2">
        {MOCK_INSTITUTIONS.map((institution) => (
          <li key={institution.id}>
            <button
              type="button"
              onClick={() => onChoose(institution)}
              className="flex w-full items-center gap-3 rounded-lg border border-line px-4 py-3 text-left transition-colors hover:border-line-strong hover:bg-surface-2"
            >
              <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
                <Landmark className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-ink">{institution.name}</span>
                <span className="block text-sm text-ink-2">{institution.products.map(accountTypeLabel).join(', ')}</span>
              </span>
              <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-3" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * Step 3: the bank sign-in that, in production, happens inside Plaid's own window.
 *
 * NFR1 / R-02 (CRITICAL): the username and password typed here stay inside this simulated
 * Plaid widget. They are checked locally, the way Plaid checks them on its own servers, and are
 * NEVER sent to the Aura Economics API. Only the public token from step 4 is. A test inspects the
 * exchange request body to enforce this.
 */
function BankSignIn({ institution, onAccepted, onRejected, onBack }: { institution: MockInstitution; onAccepted: () => void; onRejected: () => void; onBack: () => void }) {
  const form = useForm<Credentials>({ resolver: zodResolver(CredentialsSchema), defaultValues: { username: '', password: '' } })
  const { errors } = form.formState
  const { setFocus } = form

  useEffect(() => setFocus('username'), [setFocus])

  const onSubmit = form.handleSubmit(({ username, password }) => {
    const accepted = username === SANDBOX_USERNAME && password === SANDBOX_PASSWORD
    form.reset() // Don't keep the credentials around once they've been checked.
    if (accepted) onAccepted()
    else onRejected()
  })

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div>
        <h3 className="flex items-center gap-2 text-base font-semibold text-ink">
          <Lock aria-hidden className="size-4 text-ink-3" />
          Sign in to {institution.name}
        </h3>
        <p className="mt-1 text-sm text-ink-2">
          This sign-in happens on Plaid&rsquo;s screen. Aura Economics never sees or stores your bank password, and only gets{' '}
          <Term term="read-only access">read-only access</Term>.
        </p>
      </div>
      <Note tone="info" icon={<Info aria-hidden />} title="Sandbox test credentials">
        Username <code className="font-mono text-ink">{SANDBOX_USERNAME}</code> and password <code className="font-mono text-ink">{SANDBOX_PASSWORD}</code>.
      </Note>
      <Note tone="warn" icon={<TriangleAlert aria-hidden />} title="Never enter real bank credentials">
        This is a class demo that only works with Plaid&rsquo;s test banks and fabricated data.
      </Note>
      <Field label="Username" error={errors.username?.message}>
        {({ id, describedBy, invalid }) => (
          <Input id={id} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby={describedBy} aria-invalid={invalid} {...form.register('username')} />
        )}
      </Field>
      <Field label="Password" error={errors.password?.message}>
        {({ id, describedBy, invalid }) => (
          <Input id={id} type="password" autoComplete="off" aria-describedby={describedBy} aria-invalid={invalid} {...form.register('password')} />
        )}
      </Field>
      <StepActions>
        <Button variant="secondary" onClick={onBack}>
          Choose a different bank
        </Button>
        <Button type="submit">Connect</Button>
      </StepActions>
    </form>
  )
}

function ExchangeError({
  institution,
  error,
  onRetry,
  onChooseAnother,
  onClose,
}: {
  institution: MockInstitution
  error: unknown
  onRetry: () => void
  onChooseAnother: () => void
  onClose: () => void
}) {
  const code = isApiError(error) ? error.code : null
  if (code === 'already_linked') {
    return (
      <div className="flex flex-col gap-4">
        <StepHeading>{institution.name} is already linked</StepHeading>
        <Alert tone="warn">
          {errorMessage(error)} Its accounts are already on your Accounts page, so nothing new was added. To reconnect it, unlink it first and then link it again.
        </Alert>
        <StepActions>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button onClick={onChooseAnother}>Choose a different bank</Button>
        </StepActions>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-4">
      <StepHeading>{code === 'aggregator_unavailable' ? 'We couldn’t reach the bank-data provider' : 'Linking didn’t finish'}</StepHeading>
      <Alert tone="bad">{errorMessage(error)} Nothing was linked.</Alert>
      <StepActions>
        <Button variant="secondary" onClick={onChooseAnother}>
          Choose a different bank
        </Button>
        <Button onClick={onRetry}>Try again</Button>
      </StepActions>
    </div>
  )
}

function LinkSuccess({ institution, accounts, onDone }: { institution: MockInstitution; accounts: Account[]; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <CircleCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-good" />
        <div>
          <StepHeading>{institution.name} is linked</StepHeading>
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
