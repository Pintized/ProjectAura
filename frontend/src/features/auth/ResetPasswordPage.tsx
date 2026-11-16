import { zodResolver } from '@hookform/resolvers/zod'
import { CircleCheck } from 'lucide-react'
import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useSearchParams } from 'react-router'
import { z } from 'zod'
import { useResetPassword } from '@/api/auth'
import { errorMessage, isApiError } from '@/api/http'
import { PasswordSchema } from '@/api/schemas'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Field, Input } from '@/components/ui/Field'

const FormSchema = z
  .object({ password: PasswordSchema, confirmPassword: z.string() })
  .refine((v) => v.password === v.confirmPassword, { path: ['confirmPassword'], message: 'Passwords don’t match' })
type FormValues = z.infer<typeof FormSchema>

/**
 * Scope FR18: choose a new password from an emailed link (/reset-password?token=…). Reachable signed in or out:
 * a successful reset signs out every browser, this one included.
 */
export default function ResetPasswordPage() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const reset = useResetPassword()
  const form = useForm<FormValues>({ resolver: zodResolver(FormSchema), defaultValues: { password: '', confirmPassword: '' } })
  const { errors } = form.formState

  // A password the server refuses (its rules match the form's, so this is rare) is shown on the field.
  useEffect(() => {
    const message = isApiError(reset.error) ? reset.error.fieldErrors?.password?.[0] : undefined
    if (message) form.setError('password', { message })
  }, [reset.error, form])

  const badLink = !token || (isApiError(reset.error) && reset.error.code === 'invalid_reset_token')
  if (badLink) {
    return (
      <div>
        <h1 tabIndex={-1} className="text-2xl font-semibold tracking-tight text-ink outline-none">This link doesn&rsquo;t work</h1>
        <Alert tone="bad" className="mt-6">
          This reset link is invalid or has expired. Links work once, for 30 minutes, and only the newest one you asked for works.
        </Alert>
        <Link to="/forgot-password" className="mt-6 inline-block text-sm font-medium text-accent underline underline-offset-2">
          Request a new link
        </Link>
      </div>
    )
  }

  if (reset.isSuccess) {
    return (
      <div>
        <CircleCheck aria-hidden className="size-8 text-good" />
        <h1 tabIndex={-1} className="mt-3 text-2xl font-semibold tracking-tight text-ink outline-none">Password changed</h1>
        <p className="mt-2 text-sm text-ink-2">
          For your security, you&rsquo;ve been signed out everywhere. Sign in with your new password. If two-step sign-in is on, you&rsquo;ll
          still need your code.
        </p>
        <Link to="/login" className="mt-6 inline-block text-sm font-medium text-accent underline underline-offset-2">
          Sign in
        </Link>
      </div>
    )
  }

  const hasFieldErrors = isApiError(reset.error) && reset.error.fieldErrors
  const onSubmit = form.handleSubmit(({ password }) => reset.mutate({ token, password }))
  return (
    <div>
      <h1 tabIndex={-1} className="text-2xl font-semibold tracking-tight text-ink outline-none">Choose a new password</h1>
      <p className="mt-1 text-sm text-ink-2">After this, every browser signed in to your account is signed out.</p>
      <form onSubmit={onSubmit} noValidate className="mt-6 flex flex-col gap-4">
        {reset.isError && !hasFieldErrors ? <Alert tone="bad">{errorMessage(reset.error)}</Alert> : null}
        <Field label="New password" hint="At least 10 characters, with a letter and a number." error={errors.password?.message}>
          {({ id, describedBy, invalid }) => (
            <Input id={id} type="password" autoComplete="new-password" aria-describedby={describedBy} aria-invalid={invalid} {...form.register('password')} />
          )}
        </Field>
        <Field label="Confirm new password" error={errors.confirmPassword?.message}>
          {({ id, describedBy, invalid }) => (
            <Input id={id} type="password" autoComplete="new-password" aria-describedby={describedBy} aria-invalid={invalid} {...form.register('confirmPassword')} />
          )}
        </Field>
        <Button type="submit" size="lg" loading={reset.isPending} className="mt-2 w-full">
          Change password
        </Button>
      </form>
    </div>
  )
}
