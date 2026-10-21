/**
 * The ONLY place that performs network I/O. Every endpoint module goes through `request`, which:
 *  - sends JSON with the session cookie (`credentials: 'include'`). Auth is an httpOnly cookie
 *    set by the backend, so the frontend never stores or reads a token;
 *  - adds `X-Requested-With`, which the backend checks as a CSRF mitigation alongside SameSite cookies;
 *  - turns non-2xx responses into `ApiError` (code/message/fieldErrors from the error envelope);
 *  - validates 2xx bodies against the zod contract so backend drift surfaces as `contract_mismatch`.
 */
import type { z } from 'zod'
import { API_BASE_URL } from './config'
import { ApiErrorBodySchema } from './schemas'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly fieldErrors: Record<string, string[]> | undefined

  constructor(status: number, code: string, message: string, fieldErrors?: Record<string, string[]>) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.fieldErrors = fieldErrors
  }

  /** The browser couldn't reach the server at all (offline, DNS, CORS). */
  get isNetworkError(): boolean {
    return this.status === 0
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}

/** Friendly copy for an error, falling back to a generic message. */
export function errorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (isApiError(error)) return error.isNetworkError ? 'Can’t reach the server. Check your connection and try again.' : error.message
  return fallback
}

type Query = Record<string, string | number | boolean | undefined | null>

export interface RequestOptions<S extends z.ZodType | undefined> {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  query?: Query
  /** Response schema. Omit for endpoints that return 204 No Content. */
  schema?: S
  signal?: AbortSignal
}

function buildUrl(path: string, query?: Query): string {
  const base = API_BASE_URL.replace(/\/$/, '')
  // Relative bases (mock mode) must be made absolute: fetch in Node/jsdom rejects relative URLs.
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost'
  const url = new URL(`${base}${path}`, origin)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  return url.toString()
}

export async function request<S extends z.ZodType | undefined = undefined>(
  path: string,
  options: RequestOptions<S> = {},
): Promise<S extends z.ZodType ? z.infer<S> : void> {
  const { method = 'GET', body, query, schema, signal } = options
  let response: Response
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'X-Requested-With': 'aura-economics',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    })
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause
    throw new ApiError(0, 'network_error', 'Network request failed')
  }

  const text = await response.text()
  const json: unknown = text ? safeJsonParse(text) : undefined

  if (!response.ok) {
    const parsed = ApiErrorBodySchema.safeParse(json)
    if (parsed.success) {
      const { code, message, fieldErrors } = parsed.data.error
      throw new ApiError(response.status, code, message, fieldErrors)
    }
    throw new ApiError(response.status, 'http_error', `Request failed (${response.status})`)
  }

  if (!schema) return undefined as S extends z.ZodType ? z.infer<S> : void
  const parsed = schema.safeParse(json)
  if (!parsed.success) {
    if (import.meta.env.DEV) console.error(`[api] Contract mismatch for ${method} ${path}`, parsed.error.issues, json)
    throw new ApiError(response.status, 'contract_mismatch', 'The server sent data in an unexpected format.')
  }
  return parsed.data as S extends z.ZodType ? z.infer<S> : void
}

function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
