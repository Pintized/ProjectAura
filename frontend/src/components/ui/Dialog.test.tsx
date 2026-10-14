import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { Dialog } from './Dialog'

function Harness() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open settings
      </button>
      <Dialog open={open} onOpenChange={setOpen} title="Edit budget">
        {/* An autofocused field steals focus before Radix's open hook runs, which is the case useReturnFocus handles. */}
        <input aria-label="Amount" autoFocus />
      </Dialog>
    </>
  )
}

describe('Dialog focus management (WCAG 2.4.3)', () => {
  it('returns focus to the plain button that opened it, even with an autofocused field', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Open settings' })
    await user.click(opener)
    expect(await screen.findByRole('dialog', { name: 'Edit budget' })).toBeInTheDocument()
    expect(screen.getByLabelText('Amount')).toHaveFocus()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(opener).toHaveFocus()
  })
})
