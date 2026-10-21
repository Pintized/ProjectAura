/**
 * Fault injection for the mock backend, so failure flows can be demonstrated and tested
 * without a real outage:
 *  - llmUnavailable  → UC-LLM-01 alt 3a ("AI assistant is temporarily unavailable"), plan generation fails
 *  - aggregatorDown  → UC-DASH-01 alt 4a / NFR-REL-001 (last-known-good data + "last updated")
 *  - slowNetwork     → 2–3.5 s latency, to exercise loading states (NFR-PERF-001)
 * Toggled from Settings → Demo controls (mock mode only). Persisted in localStorage.
 */
export interface Faults {
  llmUnavailable: boolean
  aggregatorDown: boolean
  slowNetwork: boolean
}

const KEY = 'aura-economics.mock-faults'
const DEFAULTS: Faults = { llmUnavailable: false, aggregatorDown: false, slowNetwork: false }
let memory: Faults = { ...DEFAULTS }

export function getFaults(): Faults {
  try {
    const raw = globalThis.localStorage?.getItem(KEY)
    if (raw) return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Faults>) }
  } catch {
    /* storage unavailable: fall back to memory */
  }
  return { ...memory }
}

export function setFaults(patch: Partial<Faults>): Faults {
  const next = { ...getFaults(), ...patch }
  memory = next
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(next))
  } catch {
    /* ignore */
  }
  return next
}

export function resetFaults(): void {
  memory = { ...DEFAULTS }
  try {
    globalThis.localStorage?.removeItem(KEY)
  } catch {
    /* ignore */
  }
}
