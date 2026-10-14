import { type Location, Outlet, ScrollRestoration, useMatches } from 'react-router'
import { routeTitle, useDocumentTitle } from './routeMeta'
import { useRouteFocus } from './useRouteFocus'

/**
 * Scroll positions are keyed on the pathname, so filters that only change the query string
 * (Transactions, Accounts) keep the reader's place instead of jumping to the top.
 */
const scrollKey = (location: Location) => location.pathname

/**
 * Wraps every route, signed in or out: names the view in the document title from the deepest
 * route `handle.title`, and handles focus and scroll on route changes (see useRouteFocus).
 * The route error screen replaces this layout, so RouteError titles and focuses itself.
 */
export function RootLayout() {
  useDocumentTitle(routeTitle(useMatches()))
  useRouteFocus()
  return (
    <>
      <ScrollRestoration getKey={scrollKey} />
      <Outlet />
    </>
  )
}
