import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate } from 'react-router'
import { z } from 'zod'
import { useRegister } from '@/api/auth'
import { errorMessage, isApiError } from '@/api/http'
import { RegisterInputSchema } from '@/api/schemas'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Field, Input } from '@/components/ui/Field'

const FormSchema = RegisterInputSchema.extend({ confirmPassword: z.string() }).refine((v) => v.password === v.confirmPassword, {
  path: ['confirmPassword'],
  message: 'Passwords don’t match',
})
type FormValues = z.infer<typeof FormSchema>

/** UC-AUTH-01 Register an account (FR-AUTH-001). Passwords are hashed server-side (NFR-SEC-001). */
export default function RegisterPage() {
  const register = useRegister()
  const navigate = useNavigate()
  const form = useForm<FormValues>({
    resolver: zodResolver(FormSchema),
    defaultValues: { displayName: '', email: '', password: '', confirmPassword: '' },
  })
  const { errors } = form.formState

  // Map server-side field errors (e.g. "email already exists") onto the form.
  useEffect(() => {
    const fieldErrors = isApiError(register.error) ? register.error.fieldErrors : undefined
    for (const [field, messages] of Object.entries(fieldErrors ?? {})) {
      if (field in form.getValues()) form.setError(field as keyof FormValues, { message: messages[0] })
    }
  }, [register.error, form])

  const onSubmit = form.handleSubmit(({ confirmPassword: _c, ...values }) =>
    register.mutate(values, { onSuccess: () => navigate('/onboarding', { replace: true }) }),
  )
  const hasFieldErrors = isApiError(register.error) && register.error.fieldErrors

  return (
    <div>
      <h1 tabIndex={-1} className="text-2xl font-semibold tracking-tight text-ink outline-none">Create your account</h1>
      <p className="mt-1 text-sm text-ink-2">It takes about a minute. Next, we&rsquo;ll ask a few quick questions to personalize your plan.</p>

      <form onSubmit={onSubmit} noValidate className="mt-6 flex flex-col gap-4">
        {register.isError && !hasFieldErrors ? <Alert tone="bad">{errorMessage(register.error)}</Alert> : null}
        <Field label="Name" error={errors.displayName?.message}>
          {({ id, describedBy, invalid }) => <Input id={id} autoComplete="name" aria-describedby={describedBy} aria-invalid={invalid} {...form.register('displayName')} />}
        </Field>
        <Field label="Email" error={errors.email?.message}>
          {({ id, describedBy, invalid }) => <Input id={id} type="email" autoComplete="email" aria-describedby={describedBy} aria-invalid={invalid} {...form.register('email')} />}
        </Field>
        <Field label="Password" hint="At least 10 characters, with a letter and a number." error={errors.password?.message}>
          {({ id, describedBy, invalid }) => <Input id={id} type="password" autoComplete="new-password" aria-describedby={describedBy} aria-invalid={invalid} {...form.register('password')} />}
        </Field>
        <Field label="Confirm password" error={errors.confirmPassword?.message}>
          {({ id, describedBy, invalid }) => <Input id={id} type="password" autoComplete="new-password" aria-describedby={describedBy} aria-invalid={invalid} {...form.register('confirmPassword')} />}
        </Field>
        <Button type="submit" size="lg" loading={register.isPending} className="mt-2 w-full">
          Create account
        </Button>
        <p className="text-xs text-ink-3">
          Aura Economics is read-only and is a class project. Don&rsquo;t use a password you use anywhere else, and never enter real bank credentials.
        </p>
      </form>
      <p className="mt-6 text-center text-sm text-ink-2">
        Already have an account?{' '}
        <Link to="/login" className="font-medium text-accent underline underline-offset-2">
          Sign in
        </Link>
      </p>
    </div>
  )
}
