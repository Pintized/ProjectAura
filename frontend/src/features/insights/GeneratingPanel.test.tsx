import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GeneratingPanel } from './GeneratingPanel'

describe('GeneratingPanel (NFR-PERF-001)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows progress and counts elapsed seconds without live-announcing each tick', () => {
    render(<GeneratingPanel />)

    expect(screen.getByText('Analyzing your accounts…')).toBeInTheDocument()
    expect(screen.getByText('This usually takes a few seconds (up to 15).')).toBeInTheDocument()
    // The page announces the run once from a persistent region; the panel itself is not a live region.
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    const timer = screen.getByRole('timer')
    expect(timer).toHaveAttribute('aria-live', 'off')
    expect(timer).toHaveTextContent('0 seconds elapsed')

    act(() => vi.advanceTimersByTime(1000))
    expect(timer).toHaveTextContent('1 second elapsed')

    act(() => vi.advanceTimersByTime(4000))
    expect(timer).toHaveTextContent('5 seconds elapsed')
    expect(screen.queryByText(/taking longer than usual/)).not.toBeInTheDocument()
  })

  it('continues from when the run started, e.g. after the user navigates back mid-run', () => {
    render(<GeneratingPanel startedAt={Date.now() - 7_000} />)

    expect(screen.getByRole('timer')).toHaveTextContent('7 seconds elapsed')
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.getByRole('timer')).toHaveTextContent('8 seconds elapsed')
  })

  it('reassures the user when generation runs past the expected 15 seconds', () => {
    render(<GeneratingPanel />)

    act(() => vi.advanceTimersByTime(16_000))

    expect(screen.getByRole('timer')).toHaveTextContent('16 seconds elapsed')
    expect(screen.getByText(/taking longer than usual/)).toBeInTheDocument()
  })
})
