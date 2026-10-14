import { useCallback, useSyncExternalStore } from 'react'

/** True while `query` matches. Lets a component render ONE layout (table vs stacked list) instead of two hidden copies. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const mql = typeof window !== 'undefined' ? window.matchMedia?.(query) : undefined
      mql?.addEventListener?.('change', onChange)
      return () => mql?.removeEventListener?.('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(
    subscribe,
    () => (typeof window !== 'undefined' ? (window.matchMedia?.(query).matches ?? false) : false),
    () => false,
  )
}
