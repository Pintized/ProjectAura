import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { IS_MOCK } from './api/config'
import App from './App'
import './styles/index.css'

async function boot() {
  // Mock mode: start the in-browser backend before the first request.
  //
  // Mock code (src/api/mock) is only ever reached through a dynamic import behind this same guard:
  // here, the demo-account button (LoginPage), Settings → Demo controls and the sandbox link dialog
  // (useLinkLauncher). The env comparison is written out at each site, not only IS_MOCK, because
  // the bundler drops an import only when its condition is a literal in that module. So with
  // VITE_API_MODE=http no mock code is bundled into dist, loaded or run. (public/mockServiceWorker.js,
  // MSW's generic worker script, is still copied as a static file but is never registered.)
  // app.test.tsx fails on a static, or unguarded dynamic, import of mock code.
  if (import.meta.env.VITE_API_MODE !== 'http' && IS_MOCK) {
    const { startMockBackend } = await import('./api/mock/browser')
    await startMockBackend()
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void boot()
