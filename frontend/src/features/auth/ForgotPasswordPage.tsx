import { zodResolver } from '@hookform/resolvers/zod'
import { MailCheck } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link } from 'react-router'
import { useForgotPassword } from '@/api/auth'
import { IS_MOCK } from '@/api/config'
import { errorMessage } from '@/api/http'
import { type ForgotPasswordInput, ForgotPasswordInputSchema } from '@/api/schemas'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Field, Input } from '@/components/ui/Field'

/** Scope FR18: ask for a password reset link by email. */
export default function ForgotPasswordPage() {
  const forgot = useForgotPassword()
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [demoLink, setDemoLink] = useState<string | null>(null)
  const form = useForm<ForgotPasswordInput>({ resolver: zodResolver(ForgotPasswordInputSchema), defaultValues: { email: '' } })
  const { errors } = form.formState

  const onSubmit = form.handleSubmit((values) =>
    forgot.mutate(values, {
      onSuccess: async () => {
        setSentTo(values.email)
        // Demo mode sends no email, so it shows the link instead. Loaded on demand: a real-backend build must not
        // ship the mock (the literal env check lets the bundler drop this import there, see main.tsx).
        if (import.meta.env.VITE_API_MODE !== 'http' && IS_MOCK) {
          const { lastResetLink } = await import('@/api/mock/db')
          setDemoLink(await lastResetLink())
        }
      },
    }),
  )

  if (sentTo) {
    return (
      <div>
        <MailCheck aria-hidden className="size-8 text-accent" />
        <h1 tabIndex={-1} className="mt-3 text-2xl font-semibold tracking-tight text-ink outline-none">Check your email</h1>
        <p className="mt-2 text-sm text-ink-2">
          If an account exists for <span className="font-medium text-ink">{sentTo}</span>, we&rsquo;ve sent it a link to choose a new password.
          The link works once, for 30 minutes. Check your spam folder if it doesn&rsquo;t arrive in a few minutes.
        </p>
        {demoLink ? (
          <Alert tone="info" title="Demo mode" className="mt-6">
            No email is sent in demo mode.{' '}
            <Link to={demoLink} className="font-medium text-info underline underline-offset-2">
              Open the reset link
            </Link>
          </Alert>
        ) : null}
        <p className="mt-6 text-sm text-ink-2">
          <Link to="/login" className="font-medium text-accent underline underline-offset-2">
            Back to sign in
          </Link>
        </p>
      </div>
    )
  }

  return (
    <div>
      <h1 tabIndex={-1} className="text-2xl font-semibold tracking-tight text-ink outline-none">Reset your password</h1>
      <p className="mt-1 text-sm text-ink-2">Enter the email you signed up with and we&rsquo;ll send you a link to choose a new password.</p>
      <form onSubmit={onSubmit} noValidate className="mt-6 flex flex-col gap-4">
        {forgot.isError ? <Alert tone="bad">{errorMessage(forgot.error)}</Alert> : null}
        <Field label="Email" error={errors.email?.message}>
          {({ id, describedBy, invalid }) => (
            <Input id={id} type="email" autoComplete="email" aria-describedby={describedBy} aria-invalid={invalid} {...form.register('email')} />
          )}
        </Field>
        <Button type="submit" size="lg" loading={forgot.isPending} className="mt-2 w-full">
          Send reset link
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-ink-2">
        Remembered it?{' '}
        <Link to="/login" className="font-medium text-accent underline underline-offset-2">
          Sign in
        </Link>
      </p>
    </div>
  )
}
