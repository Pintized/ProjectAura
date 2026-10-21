import { zodResolver } from '@hookform/resolvers/zod'
import { Eye, EyeOff } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useLogin } from '@/api/auth'
import { IS_MOCK } from '@/api/config'
import { errorMessage } from '@/api/http'
import { type LoginInput, LoginInputSchema } from '@/api/schemas'
import { safeNext } from '@/lib/safeNext'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Field, Input } from '@/components/ui/Field'

/** UC-AUTH-02 Sign in. */
export default function LoginPage() {
  const login = useLogin()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [showPassword, setShowPassword] = useState(false)
  const form = useForm<LoginInput>({ resolver: zodResolver(LoginInputSchema), defaultValues: { email: '', password: '' } })
  const { errors } = form.formState

  // Loaded on click, never imported statically: the demo credentials live with the mock backend,
  // which a real-backend (http) build must not ship. The literal env check below lets the bundler
  // drop this import there (see main.tsx).
  const fillDemoAccount = async () => {
    const { DEMO_EMAIL, DEMO_PASSWORD } = await import('@/api/mock/demo')
    form.setValue('email', DEMO_EMAIL, { shouldValidate: true })
    form.setValue('password', DEMO_PASSWORD, { shouldValidate: true })
  }

  const onSubmit = form.handleSubmit((values) =>
    login.mutate(values, {
      onSuccess: (user) => navigate(user.onboardingComplete ? safeNext(params.get('next')) : '/onboarding', { replace: true }),
    }),
  )

  return (
    <div>
      <h1 tabIndex={-1} className="text-2xl font-semibold tracking-tight text-ink outline-none">Welcome back</h1>
      <p className="mt-1 text-sm text-ink-2">Sign in to see your accounts and your plan.</p>

      {import.meta.env.VITE_API_MODE !== 'http' && IS_MOCK ? (
        <Alert tone="info" title="Demo mode" className="mt-6">
          Everything here uses fabricated data.{' '}
          <button type="button" className="font-medium text-info underline underline-offset-2" onClick={() => void fillDemoAccount()}>
            Use the demo account
          </button>
        </Alert>
      ) : null}

      <form onSubmit={onSubmit} noValidate className="mt-6 flex flex-col gap-4">
        {login.isError ? <Alert tone="bad">{errorMessage(login.error)}</Alert> : null}
        <Field label="Email" error={errors.email?.message}>
          {({ id, describedBy, invalid }) => (
            <Input id={id} type="email" autoComplete="email" aria-describedby={describedBy} aria-invalid={invalid} {...form.register('email')} />
          )}
        </Field>
        <Field label="Password" error={errors.password?.message}>
          {({ id, describedBy, invalid }) => (
            <div className="relative">
              <Input
                id={id}
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                aria-describedby={describedBy}
                aria-invalid={invalid}
                className="pr-10"
                {...form.register('password')}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-ink-3 hover:text-ink"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff aria-hidden className="size-4" /> : <Eye aria-hidden className="size-4" />}
              </button>
            </div>
          )}
        </Field>
        <Button type="submit" size="lg" loading={login.isPending} className="mt-2 w-full">
          Sign in
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-ink-2">
        New to Aura Economics?{' '}
        <Link to="/register" className="font-medium text-accent underline underline-offset-2">
          Create an account
        </Link>
      </p>
    </div>
  )
}
