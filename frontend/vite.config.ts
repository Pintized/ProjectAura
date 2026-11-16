/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

const projectDir = fileURLToPath(new URL('.', import.meta.url))

/**
 * A production build must say which backend it is for. Without VITE_API_MODE the app falls back to the
 * in-browser mock, which is right for `npm run dev` but would silently ship fabricated data in a real deploy.
 */
function requireApiMode(mode: string): void {
  const env = loadEnv(mode, projectDir, 'VITE_')
  if (env.VITE_API_MODE !== 'http' && env.VITE_API_MODE !== 'mock') {
    throw new Error(
      'VITE_API_MODE must be set for a build. Use `npm run build:http` (real backend; set VITE_API_BASE_URL too) ' +
        'or `npm run build:demo` (self-contained demo on the mock backend).',
    )
  }
}

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  if (command === 'build') requireApiMode(mode)
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    server: { port: 5173 },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      css: false,
      restoreMocks: true,
      // Full-app tests render every page against the mock backend. With all files running in parallel on a slower
      // machine (Windows, CI), they can need more than the 5 s default without anything being wrong.
      testTimeout: 15_000,
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,tsx}'],
        exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**', 'src/main.tsx'],
      },
    },
  }
})
