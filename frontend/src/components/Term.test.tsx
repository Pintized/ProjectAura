import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { GLOSSARY } from '@/lib/glossary'
import { Term } from './Term'

describe('Term', () => {
  it('is named by its visible text, with the "definition" hint as a description, not part of the name', () => {
    render(
      <p>
        Your <Term term="net worth">Net worth</Term> grew.
      </p>,
    )
    const trigger = screen.getByRole('button', { name: 'Net worth' })
    expect(trigger).toHaveAccessibleDescription('Shows a short definition')
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')
    // The hint is hidden text: never shown or read as part of the sentence around the term.
    expect(screen.getByText('Shows a short definition')).not.toBeVisible()
  })

  it('keeps the hint out of the names of the table header and legend it sits in', () => {
    render(
      <>
        <table>
          <thead>
            <tr>
              <th scope="col">
                <Term term="asset class">Asset class</Term>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Stocks</td>
            </tr>
          </tbody>
        </table>
        <fieldset>
          <legend>
            Your <Term term="risk tolerance" />
          </legend>
          <input type="radio" aria-label="Moderate" />
        </fieldset>
      </>,
    )
    // The aria-label used to add ": what does this mean?" to these names in real browsers (AccName
    // takes a descendant button's aria-label). With no aria-label, the button's name is its text.
    for (const button of screen.getAllByRole('button')) expect(button).not.toHaveAttribute('aria-label')
    expect(screen.getByRole('columnheader', { name: 'Asset class' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Your risk tolerance' })).toBeInTheDocument()
  })

  it('opens a dialog named after the term, with the plain-language definition', async () => {
    const user = userEvent.setup()
    render(<Term term="emergency fund" />)
    await user.click(screen.getByRole('button', { name: 'emergency fund' }))
    const dialog = await screen.findByRole('dialog', { name: 'emergency fund' })
    expect(dialog).toHaveTextContent(GLOSSARY['emergency fund'])
  })
})
