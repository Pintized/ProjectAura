/**
 * LIVE contract test: runs the frontend's real API client (http.ts + the zod schemas in
 * schemas.ts) against a running backend, so any drift from docs/API_CONTRACT.md fails here
 * as `contract_mismatch` instead of in the browser. Skipped unless pointed at a backend:
 *
 *   cd backend && uvicorn app.main:app --port 8765          # in one terminal
 *   cd frontend && VITE_API_MODE=http VITE_API_BASE_URL=http://localhost:8765/api/v1 \
 *     VITE_CONTRACT_LIVE=1 npx vitest run src/api/contract.live.test.ts
 *
 * Covers the endpoints the backend implements today (§3.1 auth, §3.2 profile & preferences).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { authApi } from './auth'
import { API_MODE } from './config'
import { ApiError } from './http'
import { server } from './mock/node'
import { profileApi } from './profile'

const LIVE = Boolean(import.meta.env.VITE_CONTRACT_LIVE) && API_MODE === 'http'

/** Node's fetch has no cookie jar, so keep the session cookie the way a browser would. */
function installCookieJar() {
  const jar = new Map<string, string>()
  const realFetch = globalThis.fetch
  globalThis.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    if (jar.size) headers.set('Cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '))
    const response = await realFetch(input, { ...init, headers })
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(';')
      const [name, value = ''] = (pair ?? '').split('=')
      if (!name) continue
      const expired = attrs.some((a) => /max-age=0/i.test(a.trim())) || value === '' || value === '""'
      if (expired) jar.delete(name.trim())
      else jar.set(name.trim(), value)
    }
    return response
  }
  return () => {
    globalThis.fetch = realFetch
  }
}

const fails = async (p: Promise<unknown>) => (await p.then(() => null).catch((e: unknown) => e)) as ApiError

describe.skipIf(!LIVE)('live backend matches the API contract', () => {
  let restoreFetch: () => void
  const email = `contract-${Date.now()}@aurateam.io`
  const password = 'Password1234'

  beforeAll(() => {
    server.close() // let requests reach the real backend instead of the MSW mock
    restoreFetch = installCookieJar()
  })
  afterAll(() => restoreFetch())

  it('runs the whole account lifecycle through the real client and schemas', async () => {
    expect((await fails(authApi.me())).code).toBe('unauthorized')

    const user = await authApi.register({ displayName: 'Contract Test', email, password })
    expect(user).toMatchObject({ email, displayName: 'Contract Test', onboardingComplete: false, goals: [], riskTolerance: null })
    expect((await authApi.me()).id).toBe(user.id)

    const onboarded = await profileApi.update({ riskTolerance: 'moderate', goals: ['emergency_fund'], monthlyIncomeCents: 450000, onboardingComplete: true })
    expect(onboarded).toMatchObject({ riskTolerance: 'moderate', goals: ['emergency_fund'], monthlyIncomeCents: 450000, onboardingComplete: true })

    expect(await profileApi.preferences()).toEqual({ budgetAlertsEnabled: true, aiUsesProfile: true, refreshCadence: 'daily' })
    expect(await profileApi.updatePreferences({ refreshCadence: 'manual' })).toEqual({ budgetAlertsEnabled: true, aiUsesProfile: true, refreshCadence: 'manual' })

    await authApi.logout()
    expect((await fails(authApi.me())).code).toBe('unauthorized')

    const wrong = await fails(authApi.login({ email, password: 'WrongPass123' }))
    expect(wrong).toMatchObject({ status: 401, code: 'invalid_credentials', message: 'Email or password is incorrect.' })

    expect((await authApi.login({ email: email.toUpperCase(), password })).id).toBe(user.id)

    const taken = await fails(authApi.register({ displayName: 'Again', email, password }))
    expect(taken).toMatchObject({ status: 409, code: 'email_taken' })
    expect(taken.fieldErrors?.email?.length).toBeGreaterThan(0)

    const weak = await fails(authApi.register({ displayName: 'Weak', email: `weak-${email}`, password: 'short1' }))
    expect(weak).toMatchObject({ status: 422, code: 'validation_error' })
    expect(weak.fieldErrors?.password).toEqual(['Use at least 10 characters']) // same words as the frontend's form

    await profileApi.deleteAccount()
    expect((await fails(authApi.me())).code).toBe('unauthorized')
    expect((await fails(authApi.login({ email, password }))).code).toBe('invalid_credentials')
  })
})
