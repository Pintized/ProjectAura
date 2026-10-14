import { Check } from 'lucide-react'
import { RadioGroup } from 'radix-ui'
import { useId } from 'react'
import { SUMMARY_RANGES, type SummaryRange } from '@/api/schemas'
import { Spinner } from '@/components/ui/Feedback'
import { RANGE_SHORT, isSummaryRange } from './ranges'

/**
 * Single-select time range (radio-group semantics: arrow keys move the selection, Tab leaves
 * the group). The selected option shows a check as well as color (NFR-UI-001).
 */
export function RangeFilter({ value, onChange, label, busy = false }: { value: SummaryRange; onChange: (range: SummaryRange) => void; label: string; busy?: boolean }) {
  const labelId = useId()
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <span id={labelId} className="text-sm font-medium text-ink">
        {label}
      </span>
      <RadioGroup.Root
        value={value}
        onValueChange={(next) => {
          if (isSummaryRange(next)) onChange(next)
        }}
        aria-labelledby={labelId}
        orientation="horizontal"
        className="inline-flex gap-1 rounded-lg border border-line bg-surface p-1"
      >
        {SUMMARY_RANGES.map((range) => (
          <RadioGroup.Item
            key={range}
            value={range}
            className="inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm whitespace-nowrap text-ink-2 transition-colors data-[state=checked]:bg-accent-soft data-[state=checked]:font-medium data-[state=checked]:text-accent data-[state=unchecked]:hover:bg-surface-2 data-[state=unchecked]:hover:text-ink"
          >
            <RadioGroup.Indicator className="inline-flex">
              <Check aria-hidden className="size-4" />
            </RadioGroup.Indicator>
            <span>
              <span className="sr-only sm:not-sr-only">Last</span> {RANGE_SHORT[range]}
            </span>
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
      {busy ? <Spinner label="Updating" /> : null}
    </div>
  )
}
