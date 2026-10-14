import { zodResolver } from '@hookform/resolvers/zod'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useId } from 'react'
import { useForm } from 'react-hook-form'
import { useUpdateBudget } from '@/api/budgets'
import { errorMessage } from '@/api/http'
import { qk } from '@/api/keys'
import type { BudgetStatus } from '@/api/schemas'
import { categoryLabel } from '@/components/categoryMeta'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { Field } from '@/components/ui/Field'
import { BUDGET_ALERT_THRESHOLD } from '@/lib/constants'
import { formatMoney, formatPercent } from '@/lib/format'
import {
  type EditBudgetFormInput,
  type EditBudgetFormOutput,
  EditBudgetFormSchema,
  centsToDollarInput,
  isBudgetGone,
  serverFieldErrors,
} from './budgetForm'
import { DollarInput } from './DollarInput'

/** Change a budget's monthly limit (DATA-BUD). Same FR-BUD-003 rules as creating one. */
export function EditBudgetDialog({ budget, onClose, onSaved }: { budget: BudgetStatus; onClose: () => void; onSaved: (budget: BudgetStatus) => void }) {
  const update = useUpdateBudget()
  const queryClient = useQueryClient()
  const formId = useId()
  const label = categoryLabel(budget.category)
  const form = useForm<EditBudgetFormInput, unknown, EditBudgetFormOutput>({
    resolver: zodResolver(EditBudgetFormSchema),
    defaultValues: { amount: centsToDollarInput(budget.limitCents) },
  })
  const { errors } = form.formState

  const mapped = serverFieldErrors(update.error).filter(([field]) => field === 'amount')
  const gone = isBudgetGone(update.error)
  useEffect(() => {
    for (const [field, message] of serverFieldErrors(update.error)) {
      if (field === 'amount') form.setError(field, { message }, { shouldFocus: true })
    }
  }, [update.error, form])

  const onSubmit = form.handleSubmit(({ amount }) =>
    update.mutate(
      { id: budget.id, limitCents: amount },
      {
        onSuccess: (saved) => onSaved(saved),
        // Deleted in another tab or on another device: refresh the list now, so the stale card is
        // already gone when the user closes this.
        onError: (error) => {
          if (isBudgetGone(error)) void queryClient.invalidateQueries({ queryKey: qk.budgetsAll })
        },
      },
    ),
  )

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !update.isPending) onClose()
      }}
      hideClose={update.isPending}
      title={`Edit ${label} budget`}
      description={`You’ve spent ${formatMoney(budget.spentCents)} on ${label.toLowerCase()} so far this month.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={update.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={update.isPending} disabled={gone}>
            Save limit
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        {gone ? (
          <Alert tone="warn" title="This budget was already deleted">
            It may have been deleted in another tab or on another device, so there’s nothing to update. Close this window to see your current budgets.
          </Alert>
        ) : update.isError && mapped.length === 0 ? (
          <Alert tone="bad" title="We couldn’t save this limit">
            {errorMessage(update.error)}
          </Alert>
        ) : null}
        <Field
          label="Monthly limit"
          hint={`In dollars. We’ll give you a heads-up at ${formatPercent(BUDGET_ALERT_THRESHOLD)} of this amount.`}
          error={errors.amount?.message}
        >
          {({ id, describedBy, invalid }) => <DollarInput id={id} aria-describedby={describedBy} aria-invalid={invalid} autoFocus {...form.register('amount')} />}
        </Field>
      </form>
    </Dialog>
  )
}
