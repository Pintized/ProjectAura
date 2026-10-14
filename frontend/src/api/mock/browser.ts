import { setupWorker } from 'msw/browser'
import { handlers } from './handlers'

/** Start the in-browser mock backend (mock mode only; imported dynamically from main.tsx). */
export async function startMockBackend(): Promise<void> {
  const worker = setupWorker(...handlers)
  await worker.start({
    onUnhandledRequest: 'bypass',
    quiet: true,
    serviceWorker: { url: `${import.meta.env.BASE_URL}mockServiceWorker.js` },
  })
}
