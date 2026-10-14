import type { AssetClass } from '@/api/schemas'
import { formatMoney, formatPercent } from '@/lib/format'
import { ASSET_CLASS_LABEL as LABEL } from './assetClass'

/** Asset class → fixed categorical slot. Color follows the entity, never its rank. */
const SLOT: Record<AssetClass, string> = {
  stocks: 'var(--series-1)',
  bonds: 'var(--series-2)',
  cash: 'var(--series-3)',
  other: 'var(--series-4)',
}

export interface AllocationSlice {
  assetClass: AssetClass
  valueCents: number
  ratio: number
}

/**
 * Part-to-whole as a single stacked horizontal bar (≤4 segments, 2 px surface gap), not a
 * donut. The legend carries every label and value, so identity never depends on color alone.
 */
export function AllocationBar({ slices }: { slices: AllocationSlice[] }) {
  return (
    <div>
      <div role="img" aria-label={slices.map((s) => `${LABEL[s.assetClass]} ${formatPercent(s.ratio)}`).join(', ')} className="flex h-4 w-full gap-[2px] overflow-hidden rounded-[4px]">
        {slices.map((s) => (
          <div key={s.assetClass} style={{ width: `${s.ratio * 100}%`, background: SLOT[s.assetClass] }} />
        ))}
      </div>
      <ul className="mt-4 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
        {slices.map((s) => (
          <li key={s.assetClass} className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 text-ink-2">
              <span aria-hidden className="size-3 rounded-sm" style={{ background: SLOT[s.assetClass] }} />
              {LABEL[s.assetClass]}
            </span>
            <span className="text-ink tabular">
              {formatPercent(s.ratio)} · {formatMoney(s.valueCents, { whole: true })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
