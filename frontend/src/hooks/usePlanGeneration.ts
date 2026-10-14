import { useMutationState, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { PLAN_GENERATE_KEY, useGeneratePlan } from '@/api/insights'

export type PlanRunStatus = 'idle' | 'pending' | 'error' | 'success'

export interface PlanGeneration {
  status: PlanRunStatus
  error: unknown
  /** When the in-flight run started (epoch ms), so its elapsed time survives leaving the page. */
  startedAt: number | undefined
  /** Changes with every new run; undefined until there is one. */
  runId: number | undefined
  /** Starts a run, unless one is already in flight anywhere in the app. */
  start: () => void
}

/**
 * Plan generation as the current screen sees it (G-02; up to 15 s at p95, NFR-PERF-001). Every run
 * carries PLAN_GENERATE_KEY and lives in the shared mutation cache rather than in a component, so the
 * Insights page and the Dashboard plan card follow the same run. If the user leaves mid-run, or starts
 * it on one screen and opens the other, progress keeps showing and a duplicate run can't be started.
 */
export function usePlanGeneration(): PlanGeneration {
  const queryClient = useQueryClient()
  const generate = useGeneratePlan()

  // Follow the runs started on this visit, plus one still in flight from an earlier visit (or the
  // other screen). Runs that finished before this visit are ignored, so a returning user never sees
  // a stale error or "ready".
  const [firstRunId] = useState(() => {
    const cache = queryClient.getMutationCache()
    const inFlight = cache.findAll({ mutationKey: PLAN_GENERATE_KEY, status: 'pending' })[0]
    return inFlight?.mutationId ?? cache.getAll().reduce((max, mutation) => Math.max(max, mutation.mutationId), 0) + 1
  })

  const runs = useMutationState({
    filters: { mutationKey: PLAN_GENERATE_KEY },
    select: (mutation) => ({
      id: mutation.mutationId,
      status: mutation.state.status,
      error: mutation.state.error,
      submittedAt: mutation.state.submittedAt,
    }),
  })
  const latest = runs.filter((run) => run.id >= firstRunId).at(-1)

  return {
    status: latest?.status ?? 'idle',
    error: latest?.error ?? null,
    startedAt: latest?.status === 'pending' ? latest.submittedAt : undefined,
    runId: latest?.id,
    start: () => {
      // One plan run at a time across the app: each run is a slow LLM call that replaces the plan.
      if (queryClient.isMutating({ mutationKey: PLAN_GENERATE_KEY }) > 0) return
      generate.mutate()
    },
  }
}
