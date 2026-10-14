import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { request } from './http'
import { qk } from './keys'
import {
  type TransactionQuery,
  TransactionPageSchema,
  TransactionSchema,
  type UpdateTransactionInput,
} from './schemas'
import { useSessionMutation } from './session'

export const transactionsApi = {
  list: (query: TransactionQuery = {}) =>
    request('/transactions', { query: { ...query }, schema: TransactionPageSchema }),
  /** Manual category override (SRS 1.3 "Manual transaction categorization"; Scope FR5). */
  update: (id: string, input: UpdateTransactionInput) =>
    request(`/transactions/${encodeURIComponent(id)}`, { method: 'PATCH', body: input, schema: TransactionSchema }),
}

export function useTransactions(query: TransactionQuery = {}) {
  return useQuery({
    queryKey: qk.transactions(query),
    queryFn: () => transactionsApi.list(query),
    // Keep the previous page on screen while the next page or filter loads (no layout jump).
    placeholderData: keepPreviousData,
  })
}

const RECATEGORIZE_SCOPE = 'transactions:recategorize'

/**
 * Manual recategorization (SRS 1.3; Scope FR5).
 *
 * Pass the id of the transaction this hook edits. Its saves then share a mutation scope, which
 * TanStack Query runs one at a time in the order they were made, so when someone changes their mind
 * before the first save lands, the category stored (and shown) is the last one they picked, never
 * one in between. Without an id, every recategorization from this hook shares one scope instead.
 */
export function useRecategorizeTransaction(transactionId?: string) {
  const qc = useQueryClient()
  const scope = transactionId === undefined ? RECATEGORIZE_SCOPE : `${RECATEGORIZE_SCOPE}:${transactionId}`
  return useSessionMutation({
    scope: { id: scope },
    mutationFn: ({ id, category }: { id: string } & UpdateTransactionInput) => transactionsApi.update(id, { category }),
    // Refresh once the last queued choice has settled, whether it worked or not (an earlier choice
    // in the queue may have been saved). A refresh in between would flash a category the user has
    // already moved past and hold up their next save. This mutation is still pending here, so
    // "more than one" means another choice is queued behind it. Returning the refetch keeps the
    // mutation pending until the lists are fresh.
    onSettled: () => {
      if (qc.isMutating({ predicate: (m) => m.options.scope?.id === scope }) > 1) return undefined
      return Promise.all([
        qc.invalidateQueries({ queryKey: qk.transactionsAll }),
        qc.invalidateQueries({ queryKey: qk.summaryAll }),
        qc.invalidateQueries({ queryKey: qk.budgetsAll }),
      ])
    },
  })
}
