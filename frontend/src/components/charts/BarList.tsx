import type { ReactNode } from 'react'

export interface BarListItem {
  key: string
  label: ReactNode
  value: number
  /** Formatted value shown at the bar tip. */
  display: string
}

/**
 * Horizontal bar list for magnitude comparison (dataviz: bars for magnitude, one series =
 * one color). HTML, not SVG, so labels never collide or clip. The 12 px bar has a 4 px
 * rounded data end and a square baseline, and the value sits at the tip.
 */
export function BarList({ items, label }: { items: BarListItem[]; label: string }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  return (
    <ul aria-label={label} className="flex flex-col gap-3">
      {items.map((item) => (
        <li key={item.key} className="grid grid-cols-[minmax(7rem,10rem)_1fr] items-center gap-3 text-sm">
          <span className="truncate text-ink-2">{item.label}</span>
          <span className="flex min-w-0 items-center gap-2">
            <span className="h-3 rounded-r-[4px] bg-series-1" style={{ width: `${(item.value / max) * 100}%`, minWidth: 2 }} />
            <span className="shrink-0 text-ink tabular">{item.display}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}
