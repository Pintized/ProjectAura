import { http as mswHttp, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { server } from './mock/node'
import { ApiError, request } from './http'

describe('request()', () => {
  it('maps the error envelope to ApiError', async () => {
    server.use(mswHttp.get('*/api/v1/boom', () => HttpResponse.json({ error: { code: 'nope', message: 'No way', fieldErrors: { a: ['bad'] } } }, { status: 422 })))
    const err = await request('/boom', { schema: z.object({}) }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ status: 422, code: 'nope', message: 'No way', fieldErrors: { a: ['bad'] } })
  })

  it('rejects responses that break the contract with contract_mismatch', async () => {
    server.use(mswHttp.get('*/api/v1/drift', () => HttpResponse.json({ id: 123 })))
    const err = await request('/drift', { schema: z.object({ id: z.string() }) }).catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'contract_mismatch' })
  })

  it('reports network failures as status 0', async () => {
    server.use(mswHttp.get('*/api/v1/offline', () => HttpResponse.error()))
    const err = (await request('/offline').catch((e: unknown) => e)) as ApiError
    expect(err.isNetworkError).toBe(true)
  })

  it('sends the CSRF header and query params, and parses valid bodies', async () => {
    let seen: Request | undefined
    server.use(
      mswHttp.get('*/api/v1/echo', ({ request: req }) => {
        seen = req
        return HttpResponse.json({ ok: true })
      }),
    )
    const data = await request('/echo', { query: { a: 1, empty: '', skip: undefined }, schema: z.object({ ok: z.boolean() }) })
    expect(data).toEqual({ ok: true })
    expect(seen?.headers.get('x-requested-with')).toBe('aura-economics')
    expect(new URL(seen!.url).search).toBe('?a=1')
  })
})
