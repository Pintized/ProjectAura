import { zodResolver } from '@hookform/resolvers/zod'
import { CircleCheck } from 'lucide-react'
import { Controller, type DefaultValues, useForm } from 'react-hook-form'
import { z } from 'zod'
import { useMe } from '@/api/auth'
import { usePreferences, useUpdateProfile } from '@/api/profile'
import type { User } from '@/api/schemas'
import { QueryState } from '@/components/QueryState'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { Field, Input } from '@/components/ui/Field'
import { PageHeader } from '@/components/ui/PageHeader'
import { formatDate } from '@/lib/format'
import { DeleteAccountSection } from './DeleteAccountSection'
import { GoalsField, MonthlyIncomeField, RiskToleranceField } from './ProfileFields'
import {
  GoalsInputSchema,
  MonthlyIncomeInputSchema,
  RiskToleranceInputSchema,
  financialDefaults,
  incomeInputToCents,
  sortServerErrors,
} from './profileOptions'

const ProfileFormSchema = z.object({
  displayName: z.string().trim().min(1, 'Enter your name').max(60, 'Use 60 characters or fewer'),
  riskTolerance: RiskToleranceInputSchema,
  goals: GoalsInputSchema,
  monthlyIncome: MonthlyIncomeInputSchema,
})
type FormInput = z.input<typeof ProfileFormSchema>
type FormValues = z.output<typeof ProfileFormSchema>

const isFormField = (field: string): field is keyof FormInput => field in ProfileFormSchema.shape

const toFormValues = (user: User): DefaultValues<FormInput> => ({ displayName: user.displayName, ...financialDefaults(user) })

/** Instructor-required "User Profile": personal info, financial profile (DATA-USER), and account deletion (Scope FR20). */
export default function ProfilePage() {
  const me = useMe()
  return (
    <>
      <PageHeader title="Profile" description="Your personal details and the answers that personalize your AI plan." />
      <QueryState query={me} errorTitle="We couldn’t load your profile">
        {(user) =>
          user ? (
            <div className="flex flex-col gap-6">
              <ProfileForm user={user} />
              <DeleteAccountSection />
            </div>
          ) : null
        }
      </QueryState>
    </>
  )
}

function ProfileForm({ user }: { user: User }) {
  const update = useUpdateProfile()
  const form = useForm<FormInput, unknown, FormValues>({
    resolver: zodResolver(ProfileFormSchema),
    defaultValues: toFormValues(user),
  })
  const { errors, isDirty } = form.formState

  // Map server-side field errors (422 validation_error) onto the matching inputs. Anything that
  // matches no input is shown in the form-level alert instead (serverErrors.formMessage).
  const showServerErrors = (error: unknown) => {
    const { onFields } = sortServerErrors(error, isFormField)
    for (const [field, message] of Object.entries(onFields)) {
      if (isFormField(field) && typeof message === 'string') form.setError(field, { type: 'server', message })
    }
  }

  const onSubmit = form.handleSubmit((values) =>
    update.mutate(
      {
        displayName: values.displayName,
        riskTolerance: values.riskTolerance,
        goals: values.goals,
        monthlyIncomeCents: incomeInputToCents(values.monthlyIncome),
      },
      { onSuccess: (saved) => form.reset(toFormValues(saved)), onError: showServerErrors },
    ),
  )

  const serverErrors = sortServerErrors(update.error, isFormField)
  // Re-check a field as soon as it changes once it has an error, so fixed errors clear right away.
  const revalidateIfInvalid = (field: keyof FormInput) => {
    if (form.getFieldState(field).error) void form.trigger(field)
  }

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-6">
      <Card>
        <CardHeader title="Personal info" description={`Member since ${formatDate(user.createdAt)}.`} />
        <CardBody className="grid gap-5 sm:grid-cols-2">
          <Field label="Name" required hint="Shown in the top bar and used to greet you." error={errors.displayName?.message}>
            {({ id, describedBy, invalid }) => (
              <Input id={id} autoComplete="name" aria-required aria-describedby={describedBy} aria-invalid={invalid} {...form.register('displayName')} />
            )}
          </Field>
          <Field label="Email" hint="You sign in with this email. It can’t be changed here.">
            {({ id, describedBy }) => <Input id={id} type="email" value={user.email} readOnly aria-describedby={describedBy} className="bg-surface-2 text-ink-2" />}
          </Field>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Financial profile"
          description="The AI uses these answers to tailor your plan. They’re never shared with your bank, and you can turn their use off in Settings."
        />
        <CardBody className="flex flex-col gap-8">
          <Controller
            control={form.control}
            name="riskTolerance"
            render={({ field, fieldState }) => (
              <RiskToleranceField
                required
                name={field.name}
                value={field.value}
                onChange={(value) => {
                  field.onChange(value)
                  revalidateIfInvalid('riskTolerance')
                }}
                onBlur={field.onBlur}
                inputRef={field.ref}
                error={fieldState.error?.message}
                optionsClassName="md:grid-cols-3"
              />
            )}
          />
          <Controller
            control={form.control}
            name="goals"
            render={({ field, fieldState }) => (
              <GoalsField
                required
                name={field.name}
                value={field.value}
                onChange={(value) => {
                  field.onChange(value)
                  revalidateIfInvalid('goals')
                }}
                onBlur={field.onBlur}
                inputRef={field.ref}
                error={fieldState.error?.message}
              />
            )}
          />
          <MonthlyIncomeField
            error={errors.monthlyIncome?.message}
            hint="In dollars: what lands in your bank account each month after taxes. Leave it blank and the plan estimates it from your deposits."
            {...form.register('monthlyIncome')}
          />
        </CardBody>
      </Card>

      <div className="flex flex-col">
        {serverErrors.formMessage ? (
          <Alert tone="bad" title="We couldn’t save your profile" className="mb-4">
            {serverErrors.formMessage}
          </Alert>
        ) : null}
        <SavedNotice show={update.isSuccess && !isDirty} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={update.isPending}>
            Save changes
          </Button>
          {isDirty ? (
            <Button variant="ghost" onClick={() => form.reset()} disabled={update.isPending}>
              Discard changes
            </Button>
          ) : null}
        </div>
      </div>
    </form>
  )
}

/**
 * "Profile saved", inside a live region that is always mounted: screen readers often skip a
 * role="status" region that appears together with its text, so only the message is added here.
 * Styled to match <Alert tone="good">.
 */
function SavedNotice({ show }: { show: boolean }) {
  // The plan only uses these answers while "Use my profile in AI answers" is on (FR-LLM-001).
  const usesProfile = usePreferences().data?.aiUsesProfile !== false
  return (
    <div role="status">
      {show ? (
        <div className="mb-4 flex gap-3 rounded-lg bg-good-soft px-4 py-3 text-sm text-good">
          <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Profile saved</p>
            <p className="text-ink-2">
              {usesProfile
                ? 'Your next AI plan will use these answers.'
                : 'Turn on “Use my profile in AI answers” in Settings to include them in your AI plan.'}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  )
}
