import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest'
import { resetMockDb } from '@/api/mock/db'
import { resetFaults } from '@/api/mock/faults'
import { server } from '@/api/mock/node'

// findBy*/waitFor give up after 1 s by default. Under a full parallel run on a slower machine a page can take longer
// to settle, which showed up as random failures, so allow 5 s (a passing test still finishes as soon as it can).
configure({ asyncUtilTimeout: 5_000 })

// jsdom gaps that UI libraries rely on.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
}
if (!('ResizeObserver' in globalThis)) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
}
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {}
// jsdom doesn't implement scrolling; ScrollRestoration and route-change focus call this.
window.scrollTo = () => {}
if (!Element.prototype.hasPointerCapture) Element.prototype.hasPointerCapture = () => false

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
beforeEach(async () => {
  localStorage.clear()
  resetFaults()
  await resetMockDb()
})
afterEach(() => {
  cleanup()
  server.resetHandlers()
})
afterAll(() => server.close())
