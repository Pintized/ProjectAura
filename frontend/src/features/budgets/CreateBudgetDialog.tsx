import { zodResolver } from '@hookform/resolvers/zod'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useId } from 'react'
import { useForm } from 'react-hook-form'
import { useCreateBudget } from '@/api/budgets'
import { errorMessage, isApiError } from '@/api/http'
import { qk } from '@/api/keys'
import type { BudgetStatus, SpendingCategoryId } from '@/api/schemas'
import { categoryLabel } from '@/components/categoryMeta'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Field, Select } from '@/components/ui/Field'
import { BUDGET_ALERT_THRESHOLD } from '@/lib/constants'
import { formatPercent } from '@/lib/format'
import {
  type CreateBudgetFormInput,
  type CreateBudgetFormOutput,
  CreateBudgetFormSchema,
  centsToDollarInput,
  serverFieldErrors,
} from './budgetForm'
import { DollarInput } from './DollarInput'

export interface CreateBudgetPrefill {
  category: SpendingCategoryId
  limitCents: number
}

/**
 * UC-BUD-01 main flow (create a category budget). Client validation mirrors FR-BUD-003; on
 * any failure (client or server) the dialog stays open with the user's input intact so it
 * can be corrected (alt flow 2a: "returns the user to the input state").
 */
export function CreateBudgetDialog({
  available,
  prefill,
  onClose,
  onCreated,
}: {
  /** Spending categories without a budget yet. */
  available: readonly SpendingCategoryId[]
  prefill?: CreateBudgetPrefill
  onClose: () => void
  onCreated: (budget: BudgetStatus) => void
}) {
  const create = useCreateBudget()
  const queryClient = useQueryClient()
  const formId = useId()
  const form = useForm<CreateBudgetFormInput, unknown, CreateBudgetFormOutput>({
    resolver: zodResolver(CreateBudgetFormSchema),
    defaultValues: {
      category: prefill?.category ?? '',
      amount: prefill ? centsToDollarInput(prefill.limitCents) : '',
    },
  })
  const { errors } = form.formState

  // Map server field errors (422 validation_error, 409 budget_exists) onto the matching inputs.
  const mapped = serverFieldErrors(create.error)
  useEffect(() => {
    for (const [field, message] of serverFieldErrors(create.error)) form.setError(field, { message }, { shouldFocus: true })
  }, [create.error, form])

  const onSubmit = form.handleSubmit(({ category, amount }) =>
    create.mutate({ category, limitCents: amount }, { onSuccess: (budget) => onCreated(budget) }),
  )
  const noneLeft = available.length === 0

  // A 409 budget_exists means the list is out of date (e.g. a budget was added in another tab).
  // Refresh it on close, not before, so the selected category stays put while the error shows.
  const close = () => {
    if (isApiError(create.error) && create.error.code === 'budget_exists') void queryClient.invalidateQueries({ queryKey: qk.budgetsAll })
    onClose()
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !create.isPending) close()
      }}
      hideClose={create.isPending}
      title="New budget"
      description={`Pick a spending category and a monthly limit. We’ll give you a heads-up when you reach ${formatPercent(BUDGET_ALERT_THRESHOLD)} of it.`}
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={create.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={create.isPending} disabled={noneLeft}>
            Create budget
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        {create.isError && mapped.length === 0 ? (
          <Alert tone="bad" title="We couldn’t create this budget">
            {errorMessage(create.error)}
          </Alert>
        ) : null}
        <Field
          label="Category"
          hint={
            noneLeft
              ? 'Every spending category already has a budget. To change a limit, close this and choose “Edit limit” on that budget.'
              : 'One budget per category. Categories that already have one aren’t listed.'
          }
          error={errors.category?.message}
        >
          {({ id, describedBy, invalid }) => (
            <Select
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              disabled={noneLeft}
              autoFocus={!prefill}
              {...form.register('category')}
            >
              <option value="">Choose a category</option>
              {available.map((category) => (
                <option key={category} value={category}>
                  {categoryLabel(category)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Monthly limit" hint="In dollars, for example 250 or 250.50." error={errors.amount?.message}>
          {({ id, describedBy, invalid }) => (
            <DollarInput
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              disabled={noneLeft}
              autoFocus={Boolean(prefill)}
              placeholder="0.00"
              {...form.register('amount')}
            />
          )}
        </Field>
        <p className="text-sm text-ink-3">A budget only tracks your spending. It never blocks purchases or moves money.</p>
      </form>
    </Dialog>
  )
}
