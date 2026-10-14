import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { request } from './http'
import { qk } from './keys'
import {
  type Preferences,
  PreferencesSchema,
  type UpdatePreferencesInput,
  type UpdateProfileInput,
  UserSchema,
} from './schemas'
import { resetSession, useSessionMutation } from './session'

export const profileApi = {
  update: (input: UpdateProfileInput) => request('/me', { method: 'PATCH', body: input, schema: UserSchema }),
  /** Scope FR20 / DATA-USER: deletes the account and ALL associated data. */
  deleteAccount: () => request('/me', { method: 'DELETE' }),
  preferences: () => request('/me/preferences', { schema: PreferencesSchema }),
  updatePreferences: (input: UpdatePreferencesInput) =>
    request('/me/preferences', { method: 'PATCH', body: input, schema: PreferencesSchema }),
}

/**
 * Profile + onboarding answers (risk tolerance, goals, income). Updates the cached user, unless the
 * session changed meanwhile: then the response is the previous user's and is dropped.
 */
export function useUpdateProfile() {
  const qc = useQueryClient()
  return useSessionMutation({
    mutationFn: profileApi.update,
    onSuccess: (user) => {
      qc.setQueryData(qk.me, user)
      // The plan is personalized by risk tolerance/goals; mark it stale.
      void qc.invalidateQueries({ queryKey: qk.plan })
    },
  })
}

export function useDeleteAccount() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: profileApi.deleteAccount,
    onSuccess: () => resetSession(qc, null),
  })
}

export function usePreferences() {
  return useQuery({ queryKey: qk.preferences, queryFn: profileApi.preferences })
}

/**
 * Optimistic: toggles flip instantly and roll back if the server rejects the change. Neither the
 * result nor the rollback is applied once the session has changed (useSessionMutation).
 */
export function useUpdatePreferences() {
  const qc = useQueryClient()
  return useSessionMutation({
    mutationFn: profileApi.updatePreferences,
    onMutate: async (input) => {
      await qc.cancelQueries({ queryKey: qk.preferences })
      const previous = qc.getQueryData<Preferences>(qk.preferences)
      if (previous) qc.setQueryData<Preferences>(qk.preferences, { ...previous, ...input })
      return { previous }
    },
    onError: (_error, input, context) => {
      const previous = context?.previous
      if (!previous) return
      // Revert only the keys this mutation touched, so a concurrent toggle that succeeded isn't undone.
      const reverted = Object.fromEntries(Object.keys(input).map((k) => [k, previous[k as keyof Preferences]]))
      qc.setQueryData<Preferences>(qk.preferences, (current) => (current ? { ...current, ...reverted } : previous))
    },
    onSuccess: (prefs) => qc.setQueryData(qk.preferences, prefs),
  })
}
