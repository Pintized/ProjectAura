import { useEffect, useRef } from 'react'
import { isRouteErrorResponse, Link, useLocation, useNavigationType, useRouteError } from 'react-router'
import { buttonClasses } from '@/components/ui/buttonClasses'
import { useDocumentTitle } from './layout/routeMeta'

export function RouteError() {
  const error = useRouteError()
  const notFound = isRouteErrorResponse(error) && error.status === 404
  if (import.meta.env.DEV && !notFound) console.error(error)
  const title = notFound ? 'Page not found' : 'Something went wrong'
  // This screen replaces the root layout, so it names itself (WCAG 2.4.2).
  useDocumentTitle(title)

  // Reached by navigating (or after a crash), whatever had focus went with the old view, so start
  // keyboard and screen-reader users at the heading. A first load (POP) is left alone.
  const navigationType = useNavigationType()
  const { key } = useLocation()
  const headingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const active = document.activeElement
    const lost = !active || active === document.body
    if (lost && navigationType !== 'POP') headingRef.current?.focus()
  }, [key, navigationType])

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold text-ink outline-none">
        {title}
      </h1>
      <p className="max-w-md text-sm text-ink-2">
        {notFound ? 'That page doesn’t exist or has moved.' : 'An unexpected error occurred. Your data is safe. Try reloading the page.'}
      </p>
      <Link to="/dashboard" className={buttonClasses('primary')}>
        Go to dashboard
      </Link>
    </div>
  )
}

/** The in-app 404 (the `*` route). Its document title comes from the route's handle. */
export function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 tabIndex={-1} className="text-2xl font-semibold text-ink outline-none">
        Page not found
      </h1>
      <p className="max-w-md text-sm text-ink-2">That page doesn’t exist or has moved.</p>
      <Link to="/dashboard" className={buttonClasses('primary')}>
        Go to dashboard
      </Link>
    </div>
  )
}
