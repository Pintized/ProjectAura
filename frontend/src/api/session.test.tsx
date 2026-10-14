import { QueryClientProvider, useMutation } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { createQueryClient } from '@/app/queryClient'
import { signInAsDemo } from '@/test/utils'
import { assistantApi, useSendMessage } from './assistant'
import { authApi, useLogout, useRegister } from './auth'
import { ApiError } from './http'
import { insightsApi, useGeneratePlan } from './insights'
import { qk } from './keys'
import { server } from './mock/node'
import { profileApi, useUpdatePreferences, useUpdateProfile } from './profile'
import type { Preferences, User } from './schemas'
import { isUnauthorized, SessionChangedError, sessionEpoch } from './session'

const USER_B = { displayName: 'Bea Next', email: 'bea@example.test', password: 'Password1234' }

/** A promise the test opens by hand. */
function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

/** Real hooks on one QueryClient, as the app has it. */
function renderSession() {
  const queryClient = createQueryClient({ retry: false })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  const { result } = renderHook(
    () => ({
      register: useRegister(),
      logout: useLogout(),
      plan: useGeneratePlan(),
      send: useSendMessage(),
      profile: useUpdateProfile(),
      prefs: useUpdatePreferences(),
    }),
    { wrapper },
  )
  return { queryClient, result }
}

type Hooks = ReturnType<typeof renderSession>['result']

/** User A signs out, then user B registers on the same browser (and so the same QueryClient). */
async function switchToUserB(result: Hooks) {
  await act(() => result.current.logout.mutateAsync())
  await act(() => result.current.register.mutateAsync(USER_B))
}

describe('session epochs: a response for the previous user never reaches the next one', () => {
  it('drops an AI plan that finishes after A signed out and B signed in', async () => {
    const me = await signInAsDemo()
    const answer = gate()
    const answered = vi.fn()
    const realGenerate = insightsApi.generatePlan
    // The server builds A's plan now (A's cookie), but the answer only arrives when the gate opens.
    vi.spyOn(insightsApi, 'generatePlan').mockImplementation(async () => {
      const plan = await realGenerate()
      answered()
      await answer.opened
      return plan
    })
    const { queryClient, result } = renderSession()
    queryClient.setQueryData(qk.me, me)

    act(() => result.current.plan.mutate())
    await waitFor(() => expect(answered).toHaveBeenCalled())
    await switchToUserB(result)
    await act(async () => answer.open())

    await waitFor(() => expect(result.current.plan.isPending).toBe(false))
    expect(result.current.plan.error).toBeInstanceOf(SessionChangedError)
    expect(queryClient.getQueryData(qk.plan)).toBeUndefined()
    expect(queryClient.getQueryData<User>(qk.me)?.email).toBe(USER_B.email)
  })

  it('drops an assistant answer that arrives after the user changed', async () => {
    await signInAsDemo()
    const answer = gate()
    const answered = vi.fn()
    const realSend = assistantApi.send
    vi.spyOn(assistantApi, 'send').mockImplementation(async (input) => {
      const result = await realSend(input)
      answered()
      await answer.opened
      return result
    })
    const { queryClient, result } = renderSession()

    act(() => result.current.send.mutate({ content: 'How much did I spend on dining?' }))
    await waitFor(() => expect(answered).toHaveBeenCalled())
    await switchToUserB(result)
    await act(async () => answer.open())

    await waitFor(() => expect(result.current.send.isPending).toBe(false))
    expect(queryClient.getQueryData(qk.chat)).toBeUndefined()
  })

  it('never puts the previous user’s profile in place of the new one', async () => {
    await signInAsDemo()
    const answer = gate()
    const answered = vi.fn()
    const realUpdate = profileApi.update
    vi.spyOn(profileApi, 'update').mockImplementation(async (input) => {
      const user = await realUpdate(input)
      answered()
      await answer.opened
      return user
    })
    const { queryClient, result } = renderSession()

    act(() => result.current.profile.mutate({ displayName: 'Jordan A.' }))
    await waitFor(() => expect(answered).toHaveBeenCalled())
    await switchToUserB(result)
    await act(async () => answer.open())

    await waitFor(() => expect(result.current.profile.isPending).toBe(false))
    expect(queryClient.getQueryData<User>(qk.me)).toMatchObject({ email: USER_B.email, displayName: USER_B.displayName })
  })

  it('skips an optimistic rollback that would land in the next user’s settings', async () => {
    await signInAsDemo()
    const answer = gate()
    vi.spyOn(profileApi, 'updatePreferences').mockImplementation(async () => {
      await answer.opened
      throw new ApiError(500, 'server_error', 'Settings are read-only right now.')
    })
    const { queryClient, result } = renderSession()
    const prefsA = await profileApi.preferences()
    queryClient.setQueryData<Preferences>(qk.preferences, { ...prefsA, budgetAlertsEnabled: true })

    act(() => result.current.prefs.mutate({ budgetAlertsEnabled: false }))
    await waitFor(() => expect(result.current.prefs.isPending).toBe(true))
    await switchToUserB(result)
    const prefsB: Preferences = { ...(await profileApi.preferences()), budgetAlertsEnabled: false }
    queryClient.setQueryData(qk.preferences, prefsB)
    await act(async () => answer.open())

    await waitFor(() => expect(result.current.prefs.isPending).toBe(false))
    expect(queryClient.getQueryData(qk.preferences)).toEqual(prefsB)
  })

  it('does not let a late 401 from the previous user’s request sign the new user out', async () => {
    await signInAsDemo()
    const answer = gate()
    const queryClient = createQueryClient({ retry: false })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    // A plain useMutation (not session-bound), so only the client-wide 401 handler is in play.
    const { result } = renderHook(
      () => ({
        logout: useLogout(),
        register: useRegister(),
        late: useMutation({
          mutationFn: async () => {
            await answer.opened
            throw new ApiError(401, 'unauthorized', 'Please sign in to continue.')
          },
        }),
      }),
      { wrapper },
    )

    act(() => result.current.late.mutate())
    await waitFor(() => expect(result.current.late.isPending).toBe(true))
    await act(() => result.current.logout.mutateAsync())
    await act(() => result.current.register.mutateAsync(USER_B))
    await act(async () => answer.open())

    await waitFor(() => expect(result.current.late.isError).toBe(true))
    expect(queryClient.getQueryData<User>(qk.me)?.email).toBe(USER_B.email)
  })
})

describe('client-wide 401 handling (API_CONTRACT §1.6)', () => {
  it('signs the user out when a mutation gets 401 unauthorized', async () => {
    const me = await signInAsDemo()
    const { queryClient, result } = renderSession()
    queryClient.setQueryData(qk.me, me)
    const before = sessionEpoch(queryClient)
    await authApi.logout() // the session ends on the server, e.g. an inactivity timeout

    await act(() => result.current.plan.mutateAsync().catch(() => undefined))

    await waitFor(() => expect(isUnauthorized(result.current.plan.error)).toBe(true))
    expect(queryClient.getQueryData(qk.me)).toBeNull()
    expect(sessionEpoch(queryClient)).toBeGreaterThan(before)
  })

  it('keeps the user on a 401 that is not about the session (wrong password)', async () => {
    const me = await signInAsDemo()
    const queryClient = createQueryClient({ retry: false })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    const { result } = renderHook(
      () =>
        useMutation({
          mutationFn: () => Promise.reject(new ApiError(401, 'invalid_credentials', 'Email or password is incorrect.')),
        }),
      { wrapper },
    )
    queryClient.setQueryData(qk.me, me)

    await act(() => result.current.mutateAsync().catch(() => undefined))
    expect(queryClient.getQueryData(qk.me)).toEqual(me)
  })
})

describe('useLogout fails closed', () => {
  async function signedInClient() {
    const me = await signInAsDemo()
    const { queryClient, result } = renderSession()
    queryClient.setQueryData(qk.me, me)
    queryClient.setQueryData(qk.accounts, { items: [] })
    return { me, queryClient, result }
  }

  it('signs out locally only after the server ended the session', async () => {
    const { queryClient, result } = await signedInClient()
    await act(() => result.current.logout.mutateAsync())

    expect(queryClient.getQueryData(qk.me)).toBeNull()
    expect(queryClient.getQueryData(qk.accounts)).toBeUndefined()
    await expect(authApi.me()).rejects.toMatchObject({ status: 401 })
  })

  it('keeps everything when the sign-out request fails, because the server session is still valid', async () => {
    server.use(http.post('*/api/v1/auth/logout', () => HttpResponse.error()))
    const { me, queryClient, result } = await signedInClient()

    await act(() => result.current.logout.mutateAsync().catch(() => undefined))

    await waitFor(() => expect(result.current.logout.isError).toBe(true))
    expect(queryClient.getQueryData(qk.me)).toEqual(me)
    expect(queryClient.getQueryData(qk.accounts)).toEqual({ items: [] })
    expect((await authApi.me()).email).toBe(me.email)
  })

  it('treats 401 unauthorized as already signed out', async () => {
    server.use(
      http.post('*/api/v1/auth/logout', () =>
        HttpResponse.json({ error: { code: 'unauthorized', message: 'Please sign in to continue.' } }, { status: 401 }),
      ),
    )
    const { queryClient, result } = await signedInClient()

    await act(() => result.current.logout.mutateAsync().catch(() => undefined))

    expect(queryClient.getQueryData(qk.me)).toBeNull()
    expect(queryClient.getQueryData(qk.accounts)).toBeUndefined()
  })

  it('keeps everything on a 5xx', async () => {
    server.use(
      http.post('*/api/v1/auth/logout', () => HttpResponse.json({ error: { code: 'server_error', message: 'Try again.' } }, { status: 503 })),
    )
    const { me, queryClient, result } = await signedInClient()

    await act(() => result.current.logout.mutateAsync().catch(() => undefined))

    expect(queryClient.getQueryData(qk.me)).toEqual(me)
  })
})
