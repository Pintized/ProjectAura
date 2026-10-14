import { useQuery, useQueryClient } from '@tanstack/react-query'
import { request } from './http'
import { accountDerivedKeys, qk } from './keys'
import {
  AccountListSchema,
  type ExchangeInput,
  ExchangeResultSchema,
  LinkTokenSchema,
  RefreshResultSchema,
} from './schemas'
import { useSessionMutation } from './session'

/** UC-DASH-01 / INT-001. Read-only aggregation via Plaid. The backend never stores bank credentials. */
export const accountsApi = {
  list: () => request('/accounts', { schema: AccountListSchema }),
  /** Step 1 of linking: backend asks Plaid for a short-lived link_token. */
  createLinkToken: () => request('/link/token', { method: 'POST', schema: LinkTokenSchema }),
  /** Step 3 of linking: exchange Plaid Link's public_token; the backend stores the access token server-side. */
  exchange: (input: ExchangeInput) => request('/link/exchange', { method: 'POST', body: input, schema: ExchangeResultSchema }),
  unlink: (accountId: string) => request(`/accounts/${encodeURIComponent(accountId)}`, { method: 'DELETE' }),
  /** Manual refresh (Scope FR3). 503 aggregator_unavailable → accounts keep last-known-good data. */
  refresh: () => request('/accounts/refresh', { method: 'POST', schema: RefreshResultSchema }),
}

export function useAccounts() {
  return useQuery({ queryKey: qk.accounts, queryFn: accountsApi.list, select: (data) => data.items })
}

function useInvalidateAccountData() {
  const qc = useQueryClient()
  return () => Promise.all(accountDerivedKeys.map((queryKey) => qc.invalidateQueries({ queryKey })))
}

export function useCreateLinkToken() {
  return useSessionMutation({ mutationFn: accountsApi.createLinkToken })
}

export function useExchangePublicToken() {
  const invalidate = useInvalidateAccountData()
  return useSessionMutation({ mutationFn: accountsApi.exchange, onSuccess: invalidate })
}

export function useUnlinkAccount() {
  const invalidate = useInvalidateAccountData()
  return useSessionMutation({ mutationFn: accountsApi.unlink, onSuccess: invalidate })
}

export function useRefreshAccounts() {
  const invalidate = useInvalidateAccountData()
  // Invalidate on failure too: the backend marks accounts "stale" and the UI must show it (NFR-REL-001).
  return useSessionMutation({ mutationFn: accountsApi.refresh, onSettled: invalidate })
}
