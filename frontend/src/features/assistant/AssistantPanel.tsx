import { X } from 'lucide-react'
import { Dialog as RadixDialog } from 'radix-ui'
import { useRef, useState } from 'react'
import { useChatHistory, useSendMessage } from '@/api/assistant'
import { isApiError } from '@/api/http'
import { SendMessageInputSchema } from '@/api/schemas'
import { isSessionChanged, isUnauthorized } from '@/api/session'
import { AiBadge, AiDisclaimer } from '@/components/AiDisclaimer'
import { ClearConversation } from './ClearConversation'
import { Composer, type ComposerProps } from './Composer'
import { Conversation } from './Conversation'

export interface AssistantPanelProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Optional question to pre-fill when opened from elsewhere (e.g. the Insights page). */
  prefill?: string
}

/**
 * The disclaimer and question box. Sending waits until the saved conversation has loaded:
 * useSendMessage appends each answer to the cached history, so a send made before it loads
 * would leave a conversation that looks complete but is missing everything said earlier.
 * It renders inside the sheet, so the history query still runs only while the sheet is open.
 */
function ComposerFooter(props: Omit<ComposerProps, 'blocked'>) {
  const history = useChatHistory()
  return (
    <div className="flex flex-col gap-3 border-t border-line px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <AiDisclaimer />
      <Composer {...props} blocked={history.data === undefined ? 'You can send a question once your conversation loads.' : undefined} />
    </div>
  )
}

/**
 * UC-LLM-01 inline AI assistant (FR-LLM-001/002, Scope FR12/FR14) as a right-side sheet.
 * The unsent question and any in-flight send live here, so closing the sheet loses neither.
 * The history query lives in children that mount only while the sheet is open, so it loads lazily.
 */
export default function AssistantPanel({ open, onOpenChange, prefill }: AssistantPanelProps) {
  const send = useSendMessage()
  const [draft, setDraft] = useState(open && prefill ? prefill : '')
  const [inputError, setInputError] = useState<string>()
  const [announcement, setAnnouncement] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  // AppShell opens the sheet without a Radix Trigger, so remember who opened it to restore focus on close.
  const openerRef = useRef<HTMLElement | null>(null)

  // Opening with a prefill replaces the draft. A plain open keeps whatever was left unsent.
  const [seen, setSeen] = useState({ open, prefill })
  if (seen.open !== open || seen.prefill !== prefill) {
    setSeen({ open, prefill })
    if (open && prefill) {
      setDraft(prefill)
      setInputError(undefined)
    }
  }

  function focusComposer() {
    const el = textareaRef.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }

  function ask(text: string) {
    if (send.isPending) return
    const parsed = SendMessageInputSchema.safeParse({ content: text })
    if (!parsed.success) {
      setInputError(parsed.error.issues[0]?.message)
      return
    }
    const { content } = parsed.data
    setInputError(undefined)
    setAnnouncement('')
    // Optimistic: the question moves from the box into the conversation while it's in flight.
    setDraft((current) => (current.trim() === content ? '' : current))
    textareaRef.current?.focus()
    send.mutate(parsed.data, {
      onSuccess: ({ reply }) => setAnnouncement(`The assistant replied: ${reply.content}`),
      onError: (error) => {
        // Alt flow 3a: the server saved nothing, so put the question back rather than lose it.
        setDraft((current) => (current.trim() ? current : content))
        const fieldError = isApiError(error) ? error.fieldErrors?.content?.[0] : undefined
        if (fieldError) setInputError(fieldError)
      },
    })
  }

  // Invalid input is shown on the field. Anything else is the "temporarily unavailable" flow.
  // A lost or switched session isn't an AI outage: the user is being signed out, so stay quiet.
  const failed =
    send.isError &&
    !(isApiError(send.error) && send.error.code === 'validation_error') &&
    !isUnauthorized(send.error) &&
    !isSessionChanged(send.error)
  const pending = send.isPending && send.variables ? { question: send.variables.content, submittedAt: send.submittedAt } : null

  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-scrim" />
        <RadixDialog.Content
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            const active = document.activeElement
            openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null
            focusComposer()
          }}
          onCloseAutoFocus={(event) => {
            const opener = openerRef.current
            openerRef.current = null
            if (!opener?.isConnected) return
            event.preventDefault()
            opener.focus()
          }}
          className="fixed inset-y-0 right-0 z-50 flex w-[min(100vw,28rem)] flex-col border-l border-line bg-surface shadow-xl"
        >
          <div className="flex items-center gap-2 border-b border-line py-3 pr-3 pl-5">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
              <RadixDialog.Title className="text-lg font-semibold text-ink">Ask about your money</RadixDialog.Title>
              <AiBadge />
            </div>
            <ClearConversation
              disabled={send.isPending}
              onCleared={() => {
                // Resetting a running send would detach its error handling, and the question with it.
                if (!send.isPending) send.reset()
                setAnnouncement('')
              }}
              focusAfterClear={focusComposer}
            />
            <RadixDialog.Close className="rounded-md p-2 text-ink-2 hover:bg-surface-2 hover:text-ink" aria-label="Close assistant">
              <X aria-hidden className="size-5" />
            </RadixDialog.Close>
          </div>
          <RadixDialog.Description className="sr-only">
            Ask questions about your spending, income, and budgets. Answers use only your linked account data. The
            assistant can’t move money and isn’t licensed financial advice.
          </RadixDialog.Description>

          <Conversation
            pending={pending}
            failure={failed ? send.error : null}
            onAsk={ask}
            onRetry={() => ask(send.variables?.content ?? draft)}
          />

          {/* Screen readers hear each new answer without having to find it. */}
          <div aria-live="polite" aria-atomic="true" className="sr-only">
            {announcement}
          </div>

          <ComposerFooter
            value={draft}
            onChange={(value) => {
              setDraft(value)
              setInputError(undefined)
            }}
            onSubmit={() => {
              if (draft.trim()) ask(draft)
            }}
            pending={send.isPending}
            error={inputError}
            textareaRef={textareaRef}
          />
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  )
}
