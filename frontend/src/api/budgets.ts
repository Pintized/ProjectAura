import { useQuery, useQueryClient } from '@tanstack/react-query'
import { request } from './http'
import { qk } from './keys'
import { BudgetListSchema, BudgetStatusSchema, type CreateBudgetInput, type UpdateBudgetInput } from './schemas'
import { useSessionMutation } from './session'

/** UC-BUD-01 / DATA-BUD. Status (spent, ratio, level, AI tip) is computed server-side. */
export const budgetsApi = {
  list: (month?: string) => request('/budgets', { query: { month }, schema: BudgetListSchema }),
  /** FR-BUD-003: 0/negative → 422 validation_error, and no partial record is created. */
  create: (input: CreateBudgetInput) => request('/budgets', { method: 'POST', body: input, schema: BudgetStatusSchema }),
  update: (id: string, input: UpdateBudgetInput) =>
    request(`/budgets/${encodeURIComponent(id)}`, { method: 'PATCH', body: input, schema: BudgetStatusSchema }),
  remove: (id: string) => request(`/budgets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
}

export function useBudgets(month?: string) {
  return useQuery({ queryKey: qk.budgets(month), queryFn: () => budgetsApi.list(month) })
}

function useInvalidateBudgets() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: qk.budgetsAll })
}

export function useCreateBudget() {
  const invalidate = useInvalidateBudgets()
  return useSessionMutation({ mutationFn: budgetsApi.create, onSuccess: invalidate })
}

export function useUpdateBudget() {
  const invalidate = useInvalidateBudgets()
  return useSessionMutation({
    mutationFn: ({ id, ...input }: { id: string } & UpdateBudgetInput) => budgetsApi.update(id, input),
    onSuccess: invalidate,
  })
}

export function useDeleteBudget() {
  const invalidate = useInvalidateBudgets()
  return useSessionMutation({ mutationFn: budgetsApi.remove, onSuccess: invalidate })
}
