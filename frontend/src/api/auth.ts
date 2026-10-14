import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isApiError, request } from './http'
import { qk } from './keys'
import { type LoginInput, type RegisterInput, type User, UserSchema } from './schemas'
import { isUnauthorized, resetSession } from './session'

/** UC-AUTH-01 / UC-AUTH-02. Session is an httpOnly cookie managed by the backend. */
export const authApi = {
  me: () => request('/auth/me', { schema: UserSchema }),
  login: (input: LoginInput) => request('/auth/login', { method: 'POST', body: input, schema: UserSchema }),
  register: (input: RegisterInput) => request('/auth/register', { method: 'POST', body: input, schema: UserSchema }),
  logout: () => request('/auth/logout', { method: 'POST' }),
}

/** The signed-in user, or `null` when signed out (401). */
export function useMe() {
  return useQuery<User | null>({
    queryKey: qk.me,
    queryFn: async () => {
      try {
        return await authApi.me()
      } catch (error) {
        if (isApiError(error) && error.status === 401) return null
        throw error
      }
    },
    staleTime: 5 * 60_000,
    retry: false,
  })
}

/** Signing in starts a new session: nothing cached for whoever used this browser before survives. */
export function useLogin() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: authApi.login,
    onSuccess: (user) => resetSession(qc, user),
  })
}

export function useRegister() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: authApi.register,
    onSuccess: (user) => resetSession(qc, user),
  })
}

/**
 * Sign out fails closed. The session cookie is httpOnly, so only the server can end it: the user is
 * forgotten locally only once the server confirms (204), or answers `401 unauthorized` (there was no
 * session left to end). Any other failure (offline, 5xx) leaves everything as it was, so a shared
 * computer never shows the sign-in page while the old session still works.
 *
 * Call sites navigate to /login on success or when `isUnauthorized(error)` (from ./session), and
 * otherwise keep the user where they are and show "We couldn’t sign you out. Check your connection
 * and try again."
 */
export function useLogout() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: authApi.logout,
    onSuccess: () => resetSession(qc, null),
    onError: (error) => {
      if (isUnauthorized(error)) resetSession(qc, null)
    },
  })
}
