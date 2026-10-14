import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { isApiError } from '@/api/http'
import { qk } from '@/api/keys'
import { expireSession, isUnauthorized, sessionEpoch } from '@/api/session'

export function createQueryClient(options: { retry?: boolean } = {}): QueryClient {
  // The session epoch each mutation started in, so a late 401 from a previous user's request can't
  // sign out whoever is signed in now.
  const startedIn = new WeakMap<object, number>()
  const client: QueryClient = new QueryClient({
    // A 401 unauthorized means the session expired (API_CONTRACT §1.6): drop the user so the route
    // guard sends them to /login?next=<page>. GET /auth/me's own 401 is "signed out" (useMe).
    queryCache: new QueryCache({
      onError: (error, query) => {
        if (isUnauthorized(error) && query.queryKey !== qk.me) expireSession(client)
      },
    }),
    // Mutations too: otherwise an expired session shows "Please sign in" or "AI assistant is
    // temporarily unavailable" next to a Try again that can never work. Sign-in's 401 is
    // `invalid_credentials`, which isUnauthorized excludes.
    mutationCache: new MutationCache({
      onMutate: (_variables, mutation) => {
        startedIn.set(mutation, sessionEpoch(client))
      },
      onError: (error, _variables, _context, mutation) => {
        if (isUnauthorized(error) && startedIn.get(mutation) === sessionEpoch(client)) expireSession(client)
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        // Don't retry client errors (4xx), which won't fix themselves. Retry network/5xx twice.
        retry:
          options.retry === false
            ? false
            : (count, error) => !(isApiError(error) && error.status >= 400 && error.status < 500) && count < 2,
      },
      mutations: { retry: false },
    },
  })
  return client
}
