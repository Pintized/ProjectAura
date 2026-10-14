/**
 * Which backend the app talks to. Swapping mock → real FastAPI is configuration only:
 *   VITE_API_MODE=http VITE_API_BASE_URL=https://api.example.com/api/v1
 * No feature code changes, because features only ever call src/api.
 */
export type ApiMode = 'mock' | 'http'

const rawMode = import.meta.env.VITE_API_MODE
export const API_MODE: ApiMode = rawMode === 'http' ? 'http' : 'mock'

/** In mock mode requests go to same-origin /api/v1 and MSW intercepts them. */
export const MOCK_BASE_PATH = '/api/v1'

export const API_BASE_URL: string =
  API_MODE === 'http' ? (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000/api/v1') : MOCK_BASE_PATH

export const IS_MOCK = API_MODE === 'mock'
