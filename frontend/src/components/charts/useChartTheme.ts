import { useMemo } from 'react'
import { useTheme } from '@/lib/themeContext'

const VARS = ['series-1', 'series-2', 'series-3', 'series-4', 'series-5', 'chart-grid', 'chart-axis', 'chart-muted', 'chart-surface', 'ink', 'ink-2', 'ink-3'] as const
type ChartVar = (typeof VARS)[number]

/**
 * SVG presentation attributes don't reliably resolve CSS custom properties, so chart colors
 * are read from the design tokens at render time and re-read when the theme changes. That
 * keeps a single source of truth: src/styles/index.css.
 */
export function useChartTheme(): Record<ChartVar, string> {
  const { resolved } = useTheme()
  // Re-read whenever the resolved theme flips, since the token values change with it.
  return useMemo(() => readTokens(resolved), [resolved])
}

function readTokens(theme: string): Record<ChartVar, string> {
  const root = typeof document !== 'undefined' ? document.documentElement : null
  const styles = root && root.dataset.theme === theme ? getComputedStyle(root) : root ? getComputedStyle(root) : null
  const out = {} as Record<ChartVar, string>
  for (const v of VARS) out[v] = styles?.getPropertyValue(`--${v}`).trim() || '#888888'
  return out
}

/** Fixed categorical order (dataviz): color follows the entity, never its rank. */
export const SERIES = ['series-1', 'series-2', 'series-3', 'series-4', 'series-5'] as const
