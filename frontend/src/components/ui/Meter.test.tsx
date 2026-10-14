import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Meter } from './Meter'

const meter = () => screen.getByRole('meter', { name: 'Dining budget used' })
const fill = () => meter().firstElementChild

describe('Meter', () => {
  it('keeps aria-valuenow within 0–100 for an over-budget ratio, and still says the real percent', () => {
    render(<Meter ratio={1.3} level="exceeded" label="Dining budget used" />)
    expect(meter()).toHaveAttribute('aria-valuemin', '0')
    expect(meter()).toHaveAttribute('aria-valuemax', '100')
    expect(meter()).toHaveAttribute('aria-valuenow', '100')
    expect(meter()).toHaveAttribute('aria-valuetext', '130%')
    expect(fill()).toHaveStyle({ width: '100%' })
  })

  it('clamps a negative ratio to 0', () => {
    render(<Meter ratio={-0.2} label="Dining budget used" />)
    expect(meter()).toHaveAttribute('aria-valuenow', '0')
  })

  it('rounds down like the visible "% used" label, so 94.6% is never announced as 95%', () => {
    render(<Meter ratio={0.946} label="Dining budget used" />)
    expect(meter()).toHaveAttribute('aria-valuenow', '94')
    expect(meter()).toHaveAttribute('aria-valuetext', '94%')
  })

  it('announces an exact percent exactly, despite 0.29 * 100 = 28.999…', () => {
    render(<Meter ratio={2900 / 10000} label="Dining budget used" />)
    expect(meter()).toHaveAttribute('aria-valuenow', '29')
    expect(meter()).toHaveAttribute('aria-valuetext', '29%')
  })

  it('uses valueText, when given, as the spoken value', () => {
    render(<Meter ratio={0.946} label="Dining budget used" valueText="94% used" />)
    expect(meter()).toHaveAttribute('aria-valuetext', '94% used')
    expect(meter()).toHaveAttribute('aria-valuenow', '94')
  })

  it('uses fills with ≥3:1 contrast against the track for each level (WCAG 1.4.11)', () => {
    const { rerender } = render(<Meter ratio={0.5} label="Dining budget used" />)
    expect(fill()).toHaveClass('bg-meter-fill')
    rerender(<Meter ratio={0.96} level="warning" label="Dining budget used" />)
    expect(fill()).toHaveClass('bg-meter-warning')
    expect(fill()).not.toHaveClass('bg-status-warning')
    rerender(<Meter ratio={1.1} level="exceeded" label="Dining budget used" />)
    expect(fill()).toHaveClass('bg-bad')
    expect(fill()).not.toHaveClass('bg-status-critical')
  })
})
