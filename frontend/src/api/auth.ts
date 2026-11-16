import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isApiError, request } from './http'
import { qk } from './keys'
import {
  type ForgotPasswordInput,
  type LoginInput,
  type MfaCodeInput,
  MfaEnrollSchema,
  MfaRecoveryCodesSchema,
  MfaStatusSchema,
  type MfaVerifyInput,
  type RegisterInput,
  type ResetPasswordInput,
  type User,
  UserSchema,
} from './schemas'
import { isUnauthorized, resetSession } from './session'

/** UC-AUTH-01 / UC-AUTH-02. Session is an httpOnly cookie managed by the backend. */
export const authApi = {
  me: () => request('/auth/me', { schema: UserSchema }),
  login: (input: LoginInput) => request('/auth/login', { method: 'POST', body: input, schema: UserSchema }),
  register: (input: RegisterInput) => request('/auth/register', { method: 'POST', body: input, schema: UserSchema }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  mfaStatus: () => request('/auth/mfa', { schema: MfaStatusSchema }),
  mfaEnroll: () => request('/auth/mfa/enroll', { method: 'POST', schema: MfaEnrollSchema }),
  mfaVerify: (input: MfaVerifyInput) => request('/auth/mfa/verify', { method: 'POST', body: input, schema: MfaRecoveryCodesSchema }),
  mfaDisable: (input: MfaCodeInput) => request('/auth/mfa/disable', { method: 'POST', body: input }),
  mfaNewRecoveryCodes: (input: MfaCodeInput) =>
    request('/auth/mfa/recovery-codes', { method: 'POST', body: input, schema: MfaRecoveryCodesSchema }),
  forgotPassword: (input: ForgotPasswordInput) => request('/auth/password/forgot', { method: 'POST', body: input }),
  resetPassword: (input: ResetPasswordInput) => request('/auth/password/reset', { method: 'POST', body: input }),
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

/* ---------------------------------------------------------------- two-step sign-in */

/** Whether two-step sign-in is on, and how many backup codes are left. */
export function useMfaStatus() {
  return useQuery({ queryKey: qk.mfa, queryFn: authApi.mfaStatus })
}

/** Starts setup: a new secret and its otpauth:// URL. Nothing changes until `useMfaVerify` succeeds. */
export function useMfaEnroll() {
  return useMutation({ mutationFn: authApi.mfaEnroll })
}

/** Turns two-step sign-in on. Returns the backup codes, which are shown once. Other browsers are signed out. */
export function useMfaVerify() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: authApi.mfaVerify, onSettled: () => qc.invalidateQueries({ queryKey: qk.mfa }) })
}

export function useMfaDisable() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: authApi.mfaDisable, onSettled: () => qc.invalidateQueries({ queryKey: qk.mfa }) })
}

/** Replaces the backup codes; the old ones stop working. */
export function useMfaNewRecoveryCodes() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: authApi.mfaNewRecoveryCodes, onSettled: () => qc.invalidateQueries({ queryKey: qk.mfa }) })
}

/* ---------------------------------------------------------------- password reset */

/** Always succeeds for a well-formed email, whether or not it has an account (the server never says). */
export function useForgotPassword() {
  return useMutation({ mutationFn: authApi.forgotPassword })
}

/** Sets a new password from an emailed link. Every browser is signed out, this one included. */
export function useResetPassword() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: authApi.resetPassword, onSuccess: () => resetSession(qc, null) })
}
