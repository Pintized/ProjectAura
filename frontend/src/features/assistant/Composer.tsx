import { CircleAlert, SendHorizontal } from 'lucide-react'
import type { KeyboardEvent, RefObject } from 'react'
import { Button } from '@/components/ui/Button'
import { Field, Textarea } from '@/components/ui/Field'
import { cn } from '@/lib/cn'
import { MAX_QUESTION_LENGTH } from './constants'

const count = new Intl.NumberFormat('en-US')

export interface ComposerProps {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  pending: boolean
  error?: string
  /** Why a question can't be sent right now, if it can't (shown in place of the keyboard hint). */
  blocked?: string
  textareaRef: RefObject<HTMLTextAreaElement | null>
}

/** The question box (UC-LLM-01 step 2). Enter sends; Shift+Enter adds a line break. */
export function Composer({ value, onChange, onSubmit, pending, error, blocked, textareaRef }: ComposerProps) {
  // Counted the way SendMessageInputSchema checks it: spaces at either end don't count toward the limit.
  const length = value.trim().length
  const tooLong = length > MAX_QUESTION_LENGTH

  function submit() {
    if (blocked === undefined) onSubmit()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Leave Enter alone while an IME is composing (e.g. Japanese or Chinese input).
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    submit()
  }

  const hint = (
    <span className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <span>{blocked ?? 'Press Enter to send, or Shift + Enter for a new line.'}</span>
      <span className={cn('tabular inline-flex items-center gap-1', tooLong && 'font-medium text-bad')}>
        {tooLong ? <CircleAlert aria-hidden className="size-3.5" /> : null}
        <span aria-hidden>
          {count.format(length)} / {count.format(MAX_QUESTION_LENGTH)}
        </span>
        <span className="sr-only">
          {count.format(length)} of {count.format(MAX_QUESTION_LENGTH)} characters used{tooLong ? ', over the limit' : ''}
        </span>
      </span>
    </span>
  )

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <Field label="Your question" hint={hint} error={error}>
        {({ id, describedBy, invalid }) => (
          <div className="flex items-end gap-2">
            <Textarea
              ref={textareaRef}
              id={id}
              value={value}
              onChange={(event) => onChange(event.target.value)}
              onKeyDown={handleKeyDown}
              rows={2}
              placeholder="Ask about your spending, budgets, or balances…"
              aria-describedby={describedBy}
              aria-invalid={invalid || tooLong}
              className="field-sizing-content max-h-40 min-h-11 resize-none"
            />
            <Button
              type="submit"
              aria-label="Send question"
              loading={pending}
              disabled={!value.trim() || blocked !== undefined}
              icon={<SendHorizontal aria-hidden className="size-4" />}
              className="size-11 px-0"
            />
          </div>
        )}
      </Field>
    </form>
  )
}
