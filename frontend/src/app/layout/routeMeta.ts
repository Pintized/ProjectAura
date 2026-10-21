import { useEffect } from 'react'
import type { UIMatch } from 'react-router'
import { APP_NAME } from '@/lib/constants'

/**
 * Static metadata on a route's `handle`. `title` names the view in the browser tab, history and
 * bookmarks (WCAG 2.4.2 Page Titled; NFR-UI-002 navigation must be understandable).
 */
export interface RouteHandle {
  title?: string
}

function titleOf(handle: unknown): string | undefined {
  if (typeof handle !== 'object' || handle === null || !('title' in handle)) return undefined
  return typeof handle.title === 'string' ? handle.title : undefined
}

/** The title of the deepest matched route that has one, e.g. "Budgets". */
export function routeTitle(matches: readonly UIMatch[]): string | undefined {
  for (let i = matches.length - 1; i >= 0; i--) {
    const title = titleOf(matches[i]?.handle)
    if (title) return title
  }
  return undefined
}

/** "Budgets · Aura Economics", or just the app name for an untitled view. */
export function documentTitle(title: string | undefined): string {
  return title ? `${title} · ${APP_NAME}` : APP_NAME
}

export function useDocumentTitle(title: string | undefined): void {
  useEffect(() => {
    document.title = documentTitle(title)
  }, [title])
}

/**
 * After a client-side route change, move focus to the new page's h1 (falling back to #main), the
 * way a full page load starts screen readers at the new content. A page that already placed
 * focus inside #main itself (a confirmation it shows on arrival, say) keeps it.
 */
export function focusPageHeading(): void {
  const main = document.getElementById('main')
  const active = document.activeElement
  if (main && active && active !== main && main.contains(active)) return
  const target = main?.querySelector<HTMLElement>('h1') ?? document.querySelector<HTMLElement>('h1') ?? main
  if (!target) return
  // PageHeader's h1 is already focusable from script; make sure any other heading is too.
  if (!target.hasAttribute('tabindex')) target.tabIndex = -1
  // The scroll position is the router's job (top for new entries, restored on Back).
  target.focus({ preventScroll: true })
}
