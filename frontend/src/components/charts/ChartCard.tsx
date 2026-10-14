import { ChartColumn, Table2 } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { Card, CardHeader } from '@/components/ui/Card'
import { cn } from '@/lib/cn'

export interface ChartTable {
  caption: string
  columns: string[]
  rows: Array<Array<ReactNode>>
}

/**
 * Card wrapper for every chart. Each chart ships with a table-view twin (dataviz: tooltips
 * enhance, never gate), so every value is readable without hovering and by screen readers.
 */
export function ChartCard({
  title,
  description,
  action,
  table,
  children,
  className,
  headingLevel = 'h2',
}: {
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  table: ChartTable
  children: ReactNode
  className?: string
  /** Use 'h3' when the chart sits under a section heading. */
  headingLevel?: 'h2' | 'h3'
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const regionId = useId()
  const titleId = useId()
  const toggleLabelId = useId()
  return (
    <Card className={cn('flex flex-col', className)}>
      <CardHeader
        as={headingLevel}
        title={title}
        titleId={titleId}
        description={description}
        action={
          <>
            {action}
            {/* The label names the action ("Table view" / "Chart view"), so there is no aria-pressed: the
                pair would announce "Chart view, pressed" while the table shows. The chart's title is
                part of the name, so each toggle is distinct in a list of buttons (NFR-UI-002). */}
            <button
              type="button"
              onClick={() => setView(view === 'chart' ? 'table' : 'chart')}
              aria-controls={regionId}
              aria-labelledby={`${toggleLabelId} ${titleId}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
            >
              {view === 'chart' ? <Table2 aria-hidden className="size-4" /> : <ChartColumn aria-hidden className="size-4" />}
              <span id={toggleLabelId}>{view === 'chart' ? 'Table view' : 'Chart view'}</span>
            </button>
          </>
        }
      />
      <div id={regionId} className="flex-1 px-5 pt-3 pb-5">
        {view === 'chart' ? (
          children
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">{table.caption}</caption>
              <thead>
                <tr className="border-b border-line text-left text-ink-2">
                  {table.columns.map((c, i) => (
                    <th key={c} scope="col" className={cn('py-2 pr-4 font-medium', i > 0 && 'text-right')}>
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="tabular">
                {table.rows.map((row, r) => (
                  <tr key={r} className="border-b border-line last:border-0">
                    {row.map((cell, i) =>
                      i === 0 ? (
                        <th key={i} scope="row" className="py-2 pr-4 text-left font-normal text-ink">
                          {cell}
                        </th>
                      ) : (
                        <td key={i} className="py-2 pr-4 text-right text-ink">
                          {cell}
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  )
}
