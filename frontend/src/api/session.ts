/**
 * Who is signed in can change while a request is still in flight: sign out, sign in as someone
 * else, delete the account, or a session that expires. Each change starts a new "session epoch" on
 * the QueryClient. Work started in an earlier epoch must never write into the cache the next user
 * sees, e.g. an AI plan (up to 15 s, NFR-PERF-001) that user A started and that lands after B signs
 * in on the same browser.
 *
 * - `resetSession` is the one way to switch users: it starts a new epoch, drops the whole cache and
 *   sets the cached user. Callers navigate afterwards (the route guards read the new user then).
 * - `expireSession` handles a 401 `unauthorized` from the server (API_CONTRACT §1.6).
 * - `useSessionMutation` is `useMutation` for user-scoped writes: a result that arrives after the
 *   session changed is dropped instead of running `onSuccess`.
 */
import { type QueryClient, type UseMutationOptions, type UseMutationResult, useMutation, useQueryClient } from '@tanstack/react-query'
import { isApiError } from './http'
import { qk } from './keys'
import type { User } from './schemas'

const epochs = new WeakMap<QueryClient, number>()

/** The client's current session epoch. It only ever increases. */
export function sessionEpoch(qc: QueryClient): number {
  return epochs.get(qc) ?? 0
}

function nextEpoch(qc: QueryClient): void {
  epochs.set(qc, sessionEpoch(qc) + 1)
}

/**
 * A new user (or nobody) is signed in: forget everything cached for the previous one. In-flight
 * queries are cancelled by `clear()`, and in-flight session mutations see the new epoch and drop
 * their results.
 */
export function resetSession(qc: QueryClient, user: User | null): void {
  nextEpoch(qc)
  qc.clear()
  qc.setQueryData(qk.me, user)
}

/**
 * The server ended the session (it expired, or it was revoked). The cached user is set to `null` in
 * place, so the route guards already watching it re-render and send the user to /login?next=….
 * Anything still in flight is dropped (new epoch), and the next sign-in clears the rest of the
 * cache through `resetSession`.
 */
export function expireSession(qc: QueryClient): void {
  nextEpoch(qc)
  qc.setQueryData(qk.me, null)
}

/**
 * True for `401 unauthorized`: there is no valid session (API_CONTRACT §1.9). Sign-in's
 * `401 invalid_credentials` is a wrong password, not a lost session, so it is excluded.
 */
export function isUnauthorized(error: unknown): boolean {
  return isApiError(error) && error.status === 401 && error.code === 'unauthorized'
}

/** A session mutation fails with this when the user changed before its response arrived. */
export class SessionChangedError extends Error {
  constructor() {
    super('The signed-in user changed before this request finished.')
    this.name = 'SessionChangedError'
  }
}

export function isSessionChanged(error: unknown): error is SessionChangedError {
  return error instanceof SessionChangedError
}

type SessionMutationOptions<TData, TVariables, TOnMutateResult> = Omit<
  UseMutationOptions<TData, Error, TVariables, TOnMutateResult>,
  'mutationFn'
> & { mutationFn: (variables: TVariables) => Promise<TData> }

/**
 * `useMutation` for anything that reads or writes the signed-in user's data. If the session changes
 * while the request is in flight, its result (or error) belongs to the previous user: the mutation
 * fails with `SessionChangedError`, so `onSuccess` never writes it into the cache, and the hook's
 * own `onError`/`onSettled` (e.g. an optimistic rollback) are skipped too.
 */
export function useSessionMutation<TData = unknown, TVariables = void, TOnMutateResult = unknown>({
  mutationFn,
  onError,
  onSettled,
  ...options
}: SessionMutationOptions<TData, TVariables, TOnMutateResult>): UseMutationResult<TData, Error, TVariables, TOnMutateResult> {
  const qc = useQueryClient()
  return useMutation<TData, Error, TVariables, TOnMutateResult>({
    ...options,
    mutationFn: async (variables) => {
      const epoch = sessionEpoch(qc)
      let data: TData
      try {
        data = await mutationFn(variables)
      } catch (error) {
        throw sessionEpoch(qc) === epoch ? error : new SessionChangedError()
      }
      if (sessionEpoch(qc) !== epoch) throw new SessionChangedError()
      return data
    },
    onError: (error, ...rest) => (isSessionChanged(error) ? undefined : onError?.(error, ...rest)),
    onSettled: (data, error, ...rest) => (isSessionChanged(error) ? undefined : onSettled?.(data, error, ...rest)),
  })
}
