import type { ReactNode } from 'react'

/**
 * Every page gets exactly one h1, so the screen-reader page outline is predictable. The h1 is
 * focusable from script only (tabIndex -1): after a client-side route change, focus moves here so
 * the new page is announced (NFR-UI-002; see app/layout/useRouteFocus).
 */
export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 tabIndex={-1} className="text-2xl font-semibold tracking-tight text-ink outline-none">
          {title}
        </h1>
        {description ? <p className="mt-1 max-w-2xl text-sm text-ink-2">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  )
}
