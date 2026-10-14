import { useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigationType } from 'react-router'
import { focusPageHeading } from './routeMeta'

const INTERACTIONS = ['pointerdown', 'keydown', 'click'] as const

/**
 * Focus and scroll for client-side route changes (NFR-UI-002; WCAG 2.4.3 focus order).
 *
 * On a new pathname, new history entries scroll to the top (<ScrollRestoration> restores Back/
 * Forward positions) and focus moves to the new page's h1, so screen-reader users hear where they
 * landed instead of staying on the link they used.
 *
 * The first load is left alone, so the skip link stays the first Tab stop. That includes the guard
 * redirects that follow it (/ → /dashboard, signed-out → /login), so "first load" lasts until the
 * user first does something on the page. Keyed on the pathname only: filters that change just the
 * query string never take focus.
 */
export function useRouteFocus(): void {
  const { pathname } = useLocation()
  const navigationType = useNavigationType()
  const previous = useRef<string | null>(null)
  const interacted = useRef(false)

  useEffect(() => {
    const mark = () => {
      interacted.current = true
    }
    for (const type of INTERACTIONS) document.addEventListener(type, mark, true)
    return () => {
      for (const type of INTERACTIONS) document.removeEventListener(type, mark, true)
    }
  }, [])

  // A layout effect, so it lands before paint and before the new page's own mount effects, which
  // may move focus somewhere more specific and should win.
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = pathname
    if (before === pathname) return
    if (before !== null && navigationType !== 'POP') window.scrollTo(0, 0)
    // Mounting on a PUSH/REPLACE means this layout replaced the route error screen after a link.
    const firstLoad = before === null ? navigationType === 'POP' : !interacted.current
    if (!firstLoad) focusPageHeading()
  }, [pathname, navigationType])
}
