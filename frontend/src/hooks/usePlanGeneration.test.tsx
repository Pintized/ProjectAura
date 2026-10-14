import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { insightsApi, PLAN_GENERATE_KEY, useGeneratePlan } from '@/api/insights'
import type { FinancialPlan } from '@/api/schemas'
import { Providers } from '@/app/Providers'
import { createQueryClient } from '@/app/queryClient'
import { signInAsDemo } from '@/test/utils'
import { usePlanGeneration } from './usePlanGeneration'

/** Holds plan generation open until `release()` is called, then lets the real mock backend answer. */
function holdGeneration() {
  const realGenerate = insightsApi.generatePlan
  let release: (() => void) | undefined
  const spy = vi.spyOn(insightsApi, 'generatePlan').mockImplementation(
    () =>
      new Promise<FinancialPlan>((resolve, reject) => {
        release = () => void realGenerate().then(resolve, reject)
      }),
  )
  return {
    spy,
    release: async () => {
      await waitFor(() => expect(release).toBeDefined())
      await act(async () => release?.())
    },
  }
}

/** Every hook rendered with this shares one QueryClient, like two screens of the same app. */
function sharedClient() {
  const client = createQueryClient({ retry: false })
  const wrapper = ({ children }: { children: ReactNode }) => <Providers client={client}>{children}</Providers>
  return { client, wrapper }
}

describe('usePlanGeneration (G-02, NFR-PERF-001)', () => {
  it('starts only one run at a time, even when two screens ask for one', async () => {
    await signInAsDemo()
    const generation = holdGeneration()
    const { client, wrapper } = sharedClient()
    const { result } = renderHook(() => ({ dashboard: usePlanGeneration(), insights: usePlanGeneration() }), { wrapper })

    act(() => {
      result.current.dashboard.start()
      result.current.insights.start()
    })

    expect(client.isMutating({ mutationKey: PLAN_GENERATE_KEY })).toBe(1)
    await waitFor(() => expect(result.current.insights.status).toBe('pending'))
    expect(result.current.dashboard.status).toBe('pending')
    expect(result.current.dashboard.runId).toBe(result.current.insights.runId)

    await generation.release()

    await waitFor(() => expect(result.current.insights.status).toBe('success'))
    expect(result.current.dashboard.status).toBe('success')
    expect(generation.spy).toHaveBeenCalledTimes(1)
  })

  it('follows a run tagged with PLAN_GENERATE_KEY that started before it mounted', async () => {
    await signInAsDemo()
    const generation = holdGeneration()
    const { wrapper } = sharedClient()
    const starter = renderHook(() => useGeneratePlan(), { wrapper })
    act(() => starter.result.current.mutate())

    const { result } = renderHook(() => usePlanGeneration(), { wrapper })

    expect(result.current.status).toBe('pending')
    expect(result.current.startedAt).toEqual(expect.any(Number))

    await generation.release()
    await waitFor(() => expect(result.current.status).toBe('success'))
    expect(generation.spy).toHaveBeenCalledTimes(1)
  })

  it('ignores runs that finished before it mounted', async () => {
    await signInAsDemo()
    const { wrapper } = sharedClient()
    const first = renderHook(() => usePlanGeneration(), { wrapper })
    act(() => first.result.current.start())
    await waitFor(() => expect(first.result.current.status).toBe('success'))

    const { result } = renderHook(() => usePlanGeneration(), { wrapper })
    expect(result.current.status).toBe('idle')
    expect(result.current.runId).toBeUndefined()
  })
})
