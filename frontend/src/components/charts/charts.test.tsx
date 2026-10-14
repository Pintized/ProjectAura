import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ThemeProvider } from '@/lib/theme'
import { CashflowChart } from './CashflowChart'
import { ChartCard } from './ChartCard'
import { TrendChart } from './TrendChart'

// Tests don't load index.css, so give the tokens the charts read their light-theme values.
const TOKENS = { '--ink-3': '#66655f', '--chart-muted': '#898781', '--chart-surface': '#ffffff', '--series-1': '#2a78d6', '--series-2': '#eb6834' }

beforeEach(() => {
  for (const [name, value] of Object.entries(TOKENS)) document.documentElement.style.setProperty(name, value)
  // ResponsiveContainer measures 0×0 in jsdom, so nothing would render. Give it a real box.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, top: 0, left: 0, right: 400, bottom: 200, width: 400, height: 200, toJSON: () => ({}) })
})
afterEach(() => {
  for (const name of Object.keys(TOKENS)) document.documentElement.style.removeProperty(name)
})

const TREND = [
  { date: '2026-08-03', valueCents: 1_000_000 },
  { date: '2026-08-10', valueCents: 1_050_000 },
  { date: '2026-08-17', valueCents: 1_020_000 },
]
const CASHFLOW = [
  { month: '2026-07', incomeCents: 520_000, spendingCents: 410_000 },
  { month: '2026-08', incomeCents: 520_000, spendingCents: 450_000 },
]

function renderChart(ui: React.ReactElement) {
  const utils = render(<ThemeProvider>{ui}</ThemeProvider>)
  const img = screen.getByRole('img')
  // Sanity check: the chart really rendered, so the assertions below aren't vacuous.
  expect(img.querySelector('svg.recharts-surface')).not.toBeNull()
  return { ...utils, img }
}

describe.each([
  ['TrendChart', () => <TrendChart data={TREND} label="Net worth over time" />],
  ['CashflowChart', () => <CashflowChart data={CASHFLOW} />],
])('%s', (_name, chart) => {
  it('adds no unnamed tab stop or nested "application" inside its role="img" wrapper (WCAG 4.1.2)', () => {
    const { img } = renderChart(chart())
    expect(img.querySelector('[tabindex]:not([tabindex="-1"])')).toBeNull()
    expect(img.querySelector('[role="application"]')).toBeNull()
  })

  it('draws axis tick labels in a text token that meets 4.5:1, not the decorative chart-muted gray (WCAG 1.4.3)', () => {
    const { img } = renderChart(chart())
    const ticks = img.querySelectorAll('.recharts-cartesian-axis-tick-value')
    expect(ticks.length).toBeGreaterThan(0)
    for (const tick of ticks) expect(tick).toHaveAttribute('fill', TOKENS['--ink-3'])
  })
})

describe('ChartCard', () => {
  const table = { caption: 'Net worth by week', columns: ['Week', 'Net worth'], rows: [['Aug 3', '$10,000']] }

  it('names its view toggle after the chart and does not pair a changing label with aria-pressed', async () => {
    const user = userEvent.setup()
    render(
      <>
        <ChartCard title="Net worth over time" table={table}>
          <p>chart</p>
        </ChartCard>
        <ChartCard title="Allocation" table={{ ...table, caption: 'Allocation' }}>
          <p>chart</p>
        </ChartCard>
      </>,
    )
    // Each toggle is distinguishable in a screen reader's list of buttons.
    const toggle = screen.getByRole('button', { name: 'Table view Net worth over time' })
    expect(screen.getByRole('button', { name: 'Table view Allocation' })).toBeInTheDocument()
    // The label states the action, so it must not also claim a pressed state ("Chart view, pressed").
    expect(toggle).not.toHaveAttribute('aria-pressed')

    await user.click(toggle)
    expect(toggle).toHaveAccessibleName('Chart view Net worth over time')
    expect(toggle).not.toHaveAttribute('aria-pressed')
    const region = document.getElementById(toggle.getAttribute('aria-controls') ?? '')
    expect(region).not.toBeNull()
    expect(within(region as HTMLElement).getByRole('table', { name: 'Net worth by week' })).toBeInTheDocument()
  })
})
