import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { formatMoney, formatMonth } from '@/lib/format'
import { useChartTheme } from './useChartTheme'

export interface CashflowPoint {
  month: string // YYYY-MM
  incomeCents: number
  spendingCents: number
}

/**
 * Income vs spending by month: two series in grouped columns on ONE axis (never dual-axis).
 * Categorical slots 1 and 2 in fixed order; ≤24 px columns with a 4 px rounded cap; 2 px gap
 * between columns in a group. A legend is always shown for two series.
 */
export function CashflowChart({ data, height = 240 }: { data: CashflowPoint[]; height?: number }) {
  const c = useChartTheme()
  return (
    <div>
      <ul className="mb-3 flex flex-wrap gap-4 text-sm text-ink-2" aria-label="Legend">
        <li className="inline-flex items-center gap-2">
          <span aria-hidden className="size-3 rounded-sm" style={{ background: c['series-1'] }} /> Income
        </li>
        <li className="inline-flex items-center gap-2">
          <span aria-hidden className="size-3 rounded-sm" style={{ background: c['series-2'] }} /> Spending
        </li>
      </ul>
      <div role="img" aria-label="Monthly income and spending. Use “Table view” for exact values." style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          {/* No accessibility layer: it makes the svg a nameless role="application" tab stop inside this
              role="img". ChartCard's table view is the accessible alternative (WCAG 4.1.2). */}
          <BarChart data={data} barGap={2} barCategoryGap="28%" margin={{ top: 8, right: 8, bottom: 0, left: 0 }} accessibilityLayer={false}>
            <CartesianGrid vertical={false} stroke={c['chart-grid']} />
            {/* Tick labels are text, so they use a text token (ink-3, 4.5:1 or better), not chart-muted. */}
            <XAxis dataKey="month" tickFormatter={(m: string) => formatMonth(m, true)} tick={{ fill: c['ink-3'], fontSize: 12 }} axisLine={{ stroke: c['chart-axis'] }} tickLine={false} />
            <YAxis tickFormatter={(v: number) => formatMoney(v, { compact: true })} tick={{ fill: c['ink-3'], fontSize: 12 }} axisLine={false} tickLine={false} width={64} />
            <Tooltip
              cursor={{ fill: c['chart-grid'], fillOpacity: 0.5 }}
              content={({ active, payload }) => {
                const p = payload?.[0]?.payload as CashflowPoint | undefined
                if (!active || !p) return null
                return (
                  <div className="rounded-lg border border-line bg-surface px-3 py-2 text-sm shadow-lg">
                    <p className="mb-1 text-xs text-ink-2">{formatMonth(p.month)}</p>
                    <p className="flex items-center gap-2">
                      <span aria-hidden className="h-0.5 w-3" style={{ background: c['series-1'] }} />
                      <span className="font-semibold text-ink tabular">{formatMoney(p.incomeCents, { whole: true })}</span>
                      <span className="text-ink-2">income</span>
                    </p>
                    <p className="flex items-center gap-2">
                      <span aria-hidden className="h-0.5 w-3" style={{ background: c['series-2'] }} />
                      <span className="font-semibold text-ink tabular">{formatMoney(p.spendingCents, { whole: true })}</span>
                      <span className="text-ink-2">spending</span>
                    </p>
                  </div>
                )
              }}
            />
            <Bar dataKey="incomeCents" name="Income" fill={c['series-1']} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            <Bar dataKey="spendingCents" name="Spending" fill={c['series-2']} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
