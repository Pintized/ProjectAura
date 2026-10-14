import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { formatDate, formatMoney } from '@/lib/format'
import { useChartTheme } from './useChartTheme'

export interface TrendPoint {
  date: string // YYYY-MM-DD
  valueCents: number
}

/**
 * Single-series trend over time (net worth, portfolio value): a 2 px line with a 10% area
 * wash, hairline grid, and a crosshair tooltip that snaps to the nearest point. A single
 * series needs no legend because the card title names it.
 */
export function TrendChart({ data, label, height = 220 }: { data: TrendPoint[]; label: string; height?: number }) {
  const c = useChartTheme()
  const values = data.map((d) => d.valueCents)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const pad = Math.max(1, (max - min) * 0.15)
  return (
    <div role="img" aria-label={`${label}. Use “Table view” for exact values.`} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        {/* No accessibility layer: it makes the svg a nameless role="application" tab stop inside this
            role="img". ChartCard's table view is the accessible alternative (WCAG 4.1.2). */}
        <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} accessibilityLayer={false}>
          <CartesianGrid vertical={false} stroke={c['chart-grid']} strokeWidth={1} />
          {/* Tick labels are text, so they use a text token (ink-3, 4.5:1 or better), not chart-muted. */}
          <XAxis
            dataKey="date"
            tickFormatter={(d: string) => formatDate(d, 'short')}
            tick={{ fill: c['ink-3'], fontSize: 12 }}
            axisLine={{ stroke: c['chart-axis'] }}
            tickLine={false}
            minTickGap={32}
          />
          <YAxis
            domain={[Math.floor(min - pad), Math.ceil(max + pad)]}
            tickFormatter={(v: number) => formatMoney(v, { compact: true })}
            tick={{ fill: c['ink-3'], fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            width={64}
          />
          <Tooltip
            cursor={{ stroke: c['chart-axis'], strokeWidth: 1 }}
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as TrendPoint | undefined
              if (!active || !p) return null
              return (
                <div className="rounded-lg border border-line bg-surface px-3 py-2 text-sm shadow-lg">
                  <p className="font-semibold text-ink tabular">{formatMoney(p.valueCents)}</p>
                  <p className="text-xs text-ink-2">{formatDate(p.date)}</p>
                </div>
              )
            }}
          />
          <Area
            type="monotone"
            dataKey="valueCents"
            stroke={c['series-1']}
            strokeWidth={2}
            fill={c['series-1']}
            fillOpacity={0.1}
            activeDot={{ r: 4, stroke: c['chart-surface'], strokeWidth: 2, fill: c['series-1'] }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
