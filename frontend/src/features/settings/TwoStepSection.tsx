import { zodResolver } from '@hookform/resolvers/zod'
import { Copy, Download, KeyRound, ShieldCheck, ShieldOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { type FieldValues, type Path, type UseFormReturn, useForm } from 'react-hook-form'
import { useMfaDisable, useMfaEnroll, useMfaNewRecoveryCodes, useMfaStatus, useMfaVerify } from '@/api/auth'
import { errorMessage, isApiError } from '@/api/http'
import { type MfaCodeInput, MfaCodeInputSchema, type MfaVerifyInput, MfaVerifyInputSchema } from '@/api/schemas'
import { QueryState } from '@/components/QueryState'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { Dialog } from '@/components/ui/Dialog'
import { Skeleton, Spinner } from '@/components/ui/Feedback'
import { Field, Input } from '@/components/ui/Field'

/** Below this many unused backup codes, suggest making new ones. */
const LOW_CODES = 3

/** Scope FR18 / NFR4: turn two-step sign-in on or off, and manage backup codes for a lost phone. */
export function TwoStepSection() {
  const status = useMfaStatus()
  const [open, setOpen] = useState<null | 'enable' | 'disable' | 'codes'>(null)
  const close = () => setOpen(null)
  return (
    <Card>
      <CardHeader
        title="Two-step sign-in"
        description="Ask for a code from your phone, as well as your password, every time you sign in."
        action={
          status.data ? (
            status.data.enabled ? (
              <Badge tone="good" icon={<ShieldCheck aria-hidden className="size-3.5" />}>
                On
              </Badge>
            ) : (
              <Badge icon={<ShieldOff aria-hidden className="size-3.5" />}>Off</Badge>
            )
          ) : null
        }
      />
      <CardBody className="flex flex-col gap-4">
        <QueryState query={status} loading={<Skeleton className="h-10" />} errorTitle="We couldn’t load your sign-in settings">
          {(s) =>
            s.enabled ? (
              <>
                <p className="text-sm text-ink-2">
                  You have <span className="font-medium text-ink">{s.recoveryCodesLeft}</span> unused backup{' '}
                  {s.recoveryCodesLeft === 1 ? 'code' : 'codes'}. Each one signs you in once if you lose your phone.
                </p>
                {s.recoveryCodesLeft <= LOW_CODES ? (
                  <Alert tone="warn" title="You’re running low on backup codes">
                    Make new ones so you can still sign in if you lose your phone.
                  </Alert>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" icon={<KeyRound aria-hidden className="size-4" />} onClick={() => setOpen('codes')}>
                    Get new backup codes
                  </Button>
                  <Button variant="ghost" onClick={() => setOpen('disable')}>
                    Turn off
                  </Button>
                </div>
              </>
            ) : (
              <div>
                <Button icon={<ShieldCheck aria-hidden className="size-4" />} onClick={() => setOpen('enable')}>
                  Turn on two-step sign-in
                </Button>
              </div>
            )
          }
        </QueryState>
      </CardBody>
      {open === 'enable' ? <EnableDialog onClose={close} /> : null}
      {open === 'disable' ? <DisableDialog onClose={close} /> : null}
      {open === 'codes' ? <NewCodesDialog onClose={close} /> : null}
    </Card>
  )
}

/** Puts the server's field errors (wrong code, wrong password) on the matching inputs. Returns whether it did. */
function useServerFieldErrors<T extends FieldValues>(error: unknown, form: UseFormReturn<T>): boolean {
  const fieldErrors = isApiError(error) ? error.fieldErrors : undefined
  useEffect(() => {
    for (const [field, messages] of Object.entries(fieldErrors ?? {})) {
      if (field in form.getValues()) form.setError(field as Path<T>, { message: messages[0] })
    }
  }, [fieldErrors, form])
  return Boolean(fieldErrors && Object.keys(fieldErrors).some((f) => f in form.getValues()))
}

function EnableDialog({ onClose }: { onClose: () => void }) {
  const enroll = useMfaEnroll()
  const verify = useMfaVerify()
  const form = useForm<MfaVerifyInput>({ resolver: zodResolver(MfaVerifyInputSchema), defaultValues: { code: '', password: '' } })
  const shownOnFields = useServerFieldErrors(verify.error, form)
  const { mutate: startEnroll } = enroll

  // A new secret each time the dialog opens; nothing changes on the account until the code below is verified.
  useEffect(() => startEnroll(), [startEnroll])

  if (verify.data) {
    return (
      <Dialog
        open
        onOpenChange={(o) => !o && onClose()}
        title="Two-step sign-in is on"
        description="Save these backup codes somewhere safe, such as a password manager or printed paper. Each one signs you in once if you lose your phone. You won’t see them again."
        footer={<Button onClick={onClose}>I’ve saved my codes</Button>}
      >
        <RecoveryCodes codes={verify.data.recoveryCodes} />
        <p className="mt-4 text-sm text-ink-2">Any other browsers signed in to your account have been signed out.</p>
      </Dialog>
    )
  }

  const onSubmit = form.handleSubmit((values) => verify.mutate(values))
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !verify.isPending && onClose()}
      title="Turn on two-step sign-in"
      description="You’ll need an authenticator app, such as Google Authenticator, Microsoft Authenticator, Authy or 1Password."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={verify.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="mfa-enable" loading={verify.isPending} disabled={!enroll.data}>
            Turn on
          </Button>
        </>
      }
    >
      {enroll.isError ? (
        <Alert tone="bad" title="We couldn’t start the setup" action={<Button size="sm" variant="secondary" onClick={() => startEnroll()}>Try again</Button>}>
          {errorMessage(enroll.error)}
        </Alert>
      ) : !enroll.data ? (
        <Spinner label="Preparing your setup" />
      ) : (
        <form id="mfa-enable" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <ol className="flex list-decimal flex-col gap-4 pl-5 text-sm text-ink-2">
            <li>
              Scan this QR code with your authenticator app.
              <QrCode value={enroll.data.otpauthUrl} />
              <p className="mt-2">
                Can&rsquo;t scan it? Enter this key in the app instead:{' '}
                <code className="font-mono text-ink break-all" aria-label="Setup key">
                  {enroll.data.secret.match(/.{1,4}/g)?.join(' ')}
                </code>
              </p>
            </li>
            <li>Enter the 6-digit code the app shows, and your password.</li>
          </ol>
          {verify.isError && !shownOnFields ? <Alert tone="bad">{errorMessage(verify.error)}</Alert> : null}
          <CodeAndPasswordFields form={form} codeLabel="6-digit code" codeHint={undefined} numeric />
        </form>
      )}
    </Dialog>
  )
}

function DisableDialog({ onClose }: { onClose: () => void }) {
  const disable = useMfaDisable()
  const form = useForm<MfaCodeInput>({ resolver: zodResolver(MfaCodeInputSchema), defaultValues: { code: '', password: '' } })
  const shownOnFields = useServerFieldErrors(disable.error, form)
  const onSubmit = form.handleSubmit((values) => disable.mutate(values, { onSuccess: onClose }))
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !disable.isPending && onClose()}
      title="Turn off two-step sign-in?"
      description="Your account will be protected by your password alone, and your backup codes will stop working. Other browsers will be signed out."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={disable.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="mfa-disable" variant="danger" loading={disable.isPending}>
            Turn off
          </Button>
        </>
      }
    >
      <form id="mfa-disable" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {disable.isError && !shownOnFields ? <Alert tone="bad">{errorMessage(disable.error)}</Alert> : null}
        <CodeAndPasswordFields form={form} codeLabel="Code" codeHint="A 6-digit code from your app, or one of your backup codes." />
      </form>
    </Dialog>
  )
}

function NewCodesDialog({ onClose }: { onClose: () => void }) {
  const newCodes = useMfaNewRecoveryCodes()
  const form = useForm<MfaCodeInput>({ resolver: zodResolver(MfaCodeInputSchema), defaultValues: { code: '', password: '' } })
  const shownOnFields = useServerFieldErrors(newCodes.error, form)

  if (newCodes.data) {
    return (
      <Dialog
        open
        onOpenChange={(o) => !o && onClose()}
        title="Your new backup codes"
        description="Your old codes no longer work. Save these somewhere safe; you won’t see them again."
        footer={<Button onClick={onClose}>I’ve saved my codes</Button>}
      >
        <RecoveryCodes codes={newCodes.data.recoveryCodes} />
      </Dialog>
    )
  }

  const onSubmit = form.handleSubmit((values) => newCodes.mutate(values))
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !newCodes.isPending && onClose()}
      title="Get new backup codes"
      description="You’ll get ten new codes, and the old ones will stop working."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={newCodes.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="mfa-codes" loading={newCodes.isPending}>
            Get new codes
          </Button>
        </>
      }
    >
      <form id="mfa-codes" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {newCodes.isError && !shownOnFields ? <Alert tone="bad">{errorMessage(newCodes.error)}</Alert> : null}
        <CodeAndPasswordFields form={form} codeLabel="Code" codeHint="A 6-digit code from your app, or one of your backup codes." />
      </form>
    </Dialog>
  )
}

function CodeAndPasswordFields<T extends { code: string; password: string }>({
  form,
  codeLabel,
  codeHint,
  numeric = false,
}: {
  form: UseFormReturn<T>
  codeLabel: string
  codeHint: string | undefined
  numeric?: boolean
}) {
  const { errors } = form.formState
  const f = form as unknown as UseFormReturn<{ code: string; password: string }>
  return (
    <>
      <Field label={codeLabel} hint={codeHint} error={errors.code?.message as string | undefined}>
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            autoComplete="one-time-code"
            autoCapitalize="off"
            spellCheck={false}
            inputMode={numeric ? 'numeric' : undefined}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            {...f.register('code')}
          />
        )}
      </Field>
      <Field label="Password" error={errors.password?.message as string | undefined}>
        {({ id, describedBy, invalid }) => (
          <Input id={id} type="password" autoComplete="current-password" aria-describedby={describedBy} aria-invalid={invalid} {...f.register('password')} />
        )}
      </Field>
    </>
  )
}

/** The otpauth:// URL as a QR code. The encoder is loaded only when a QR code is shown. */
function QrCode({ value }: { value: string }) {
  const [svg, setSvg] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    void import('qrcode')
      .then((QR) => QR.toString(value, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }))
      .then((markup) => !cancelled && setSvg(markup))
      .catch(() => !cancelled && setSvg(null))
    return () => {
      cancelled = true
    }
  }, [value])
  return (
    <div className="mt-3 flex size-44 items-center justify-center rounded-lg border border-line bg-white p-2">
      {svg ? (
        <img src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`} alt="QR code for your authenticator app" className="size-full" />
      ) : (
        <Spinner label="Drawing the QR code" />
      )}
    </div>
  )
}

/** The backup codes, with copy and download (they are shown only once). */
function RecoveryCodes({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false)
  const text = `Aura Economics backup codes. Each one works once.\n\n${codes.join('\n')}\n`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'))
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: 'aura-economics-backup-codes.txt' })
    a.click()
    URL.revokeObjectURL(url)
  }
  return (
    <div>
      <ul aria-label="Backup codes" className="grid grid-cols-2 gap-2 rounded-lg bg-surface-2 p-4 font-mono text-sm text-ink">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" icon={<Copy aria-hidden className="size-4" />} onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy codes'}
        </Button>
        <Button size="sm" variant="secondary" icon={<Download aria-hidden className="size-4" />} onClick={download}>
          Download
        </Button>
      </div>
    </div>
  )
}
