import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Field, Input, Select, Textarea } from './Field'

describe('Field controls', () => {
  it('outline every input, select and textarea with the 3:1 control border, not the faint divider line (WCAG 1.4.11)', () => {
    render(
      <>
        <Field label="Email">{({ id }) => <Input id={id} />}</Field>
        <Field label="Category">
          {({ id }) => (
            <Select id={id}>
              <option>Groceries</option>
            </Select>
          )}
        </Field>
        <Field label="Question">{({ id }) => <Textarea id={id} />}</Field>
      </>,
    )
    for (const control of [screen.getByLabelText('Email'), screen.getByLabelText('Category'), screen.getByLabelText('Question')]) {
      expect(control).toHaveClass('border-control-border')
      expect(control).not.toHaveClass('border-line-strong')
      // Focus and error states still override the resting border.
      expect(control).toHaveClass('focus-visible:border-focus', 'aria-[invalid=true]:border-bad')
    }
  })
})
