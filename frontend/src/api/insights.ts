import { useQuery, useQueryClient } from '@tanstack/react-query'
import { isApiError, request } from './http'
import { qk } from './keys'
import { FinancialPlanSchema } from './schemas'
import { useSessionMutation } from './session'

/** G-02 / F-03 / SC-03: the AI financial plan. Generation can take up to 15 s at p95 (NFR-PERF-001). */
export const insightsApi = {
  /** 404 not_found when no plan has been generated yet. */
  getPlan: () => request('/insights/plan', { schema: FinancialPlanSchema }),
  /** Generates (or regenerates) the plan from the current masked summary. 503 llm_unavailable on AI outage. */
  generatePlan: () => request('/insights/plan', { method: 'POST', schema: FinancialPlanSchema }),
}

/** The latest plan, or `null` if none exists yet. */
export function usePlan() {
  return useQuery({
    queryKey: qk.plan,
    queryFn: async () => {
      try {
        return await insightsApi.getPlan()
      } catch (error) {
        if (isApiError(error) && error.status === 404) return null
        throw error
      }
    },
  })
}

/** Every plan run shares this key, so any page can see a run still in flight (useIsMutating / useMutationState). */
export const PLAN_GENERATE_KEY = ['insights', 'plan', 'generate'] as const

/** A plan that finishes after the user signed out (or someone else signed in) is dropped, never cached. */
export function useGeneratePlan() {
  const qc = useQueryClient()
  return useSessionMutation({
    mutationKey: PLAN_GENERATE_KEY,
    mutationFn: insightsApi.generatePlan,
    onSuccess: (plan) => qc.setQueryData(qk.plan, plan),
  })
}
