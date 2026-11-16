import { RotateCw, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useChatHistory } from '@/api/assistant'
import { errorMessage, isApiError } from '@/api/http'
import type { ChatMessage } from '@/api/schemas'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { ErrorState, Spinner } from '@/components/ui/Feedback'
import { cn } from '@/lib/cn'
import { formatDateTime } from '@/lib/format'
import { AssistantIntro } from './AssistantIntro'
import { ASSISTANT_UNAVAILABLE } from './constants'

export interface PendingQuestion {
  question: string
  /** When the send started (ms since epoch). Tells one send apart from the next. */
  submittedAt: number
}

const BUBBLE = 'max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-6 text-ink whitespace-pre-line wrap-break-word'
const USER_BUBBLE = 'rounded-br-md bg-accent-soft'
const ASSISTANT_BUBBLE = 'rounded-bl-md bg-surface-2'

function MessageItem({ message }: { message: ChatMessage }) {
  const mine = message.role === 'user'
  return (
    <li className={cn('flex flex-col gap-1.5', mine ? 'items-end' : 'items-start')}>
      <div className={cn(BUBBLE, mine ? USER_BUBBLE : ASSISTANT_BUBBLE)}>
        <span className="sr-only">{mine ? 'You said: ' : 'Assistant said: '}</span>
        {message.content}
      </div>
      <p className="flex flex-wrap items-center gap-x-1.5 px-1 text-xs text-ink-3">
        {mine ? null : (
          <>
            {/* FR14: every AI-generated answer is labeled as such. */}
            <span className="inline-flex items-center gap-1 font-medium text-ink-2">
              <Sparkles aria-hidden className="size-3" />
              AI-generated
            </span>
            <span aria-hidden>·</span>
          </>
        )}
        <time dateTime={message.createdAt}>{formatDateTime(message.createdAt)}</time>
      </p>
    </li>
  )
}

/** A refetch can land between the server saving a pair and useSendMessage appending it, so drop repeats. */
function uniqueById(messages: ChatMessage[]): ChatMessage[] {
  const seen = new Set<string>()
  return messages.filter((message) => {
    if (seen.has(message.id)) return false
    seen.add(message.id)
    return true
  })
}

/**
 * The question to show optimistically, or null once its saved copy is in the history.
 * useSendMessage writes the saved pair into the history a moment before the send settles, so the
 * optimistic copy goes as soon as a user message that wasn't there when the send started appears.
 * A refetch mid-send doesn't hide it: the server saves the pair only once the answer is ready.
 */
function useUnsavedQuestion(pending: PendingQuestion | null, messages: ChatMessage[] | undefined): PendingQuestion | null {
  const [before, setBefore] = useState<{ submittedAt: number; ids: ReadonlySet<string> } | null>(null)
  if (pending && messages && before?.submittedAt !== pending.submittedAt) {
    setBefore({ submittedAt: pending.submittedAt, ids: new Set(messages.map((message) => message.id)) })
  }
  if (!pending) return null
  const known = before?.submittedAt === pending.submittedAt ? before.ids : null
  const saved = known !== null && (messages ?? []).some((message) => message.role === 'user' && !known.has(message.id))
  return saved ? null : pending
}

/**
 * The scrollable message area: the saved history (or its loading/error state), the intro when it's
 * empty, and any in-flight question. The in-flight question, Thinking indicator, and send failure sit
 * outside the history's own states, so they show whatever state the history is in.
 */
export function Conversation({
  pending,
  failure,
  onAsk,
  onRetry,
}: {
  pending: PendingQuestion | null
  /** A send that failed for a reason other than invalid input (alt flow 3a). */
  failure: unknown
  onAsk: (question: string) => void
  onRetry: () => void
}) {
  const history = useChatHistory()
  const scrollRef = useRef<HTMLDivElement>(null)

  const messages = history.data ? uniqueById(history.data) : undefined
  const inFlight = useUnsavedQuestion(pending, messages)
  const messageCount = messages?.length ?? 0
  const thinking = inFlight !== null
  const failed = failure !== null && failure !== undefined

  // Keep the newest message in view.
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messageCount, thinking, failed])

  return (
    <section
      ref={scrollRef}
      aria-label="Conversation"
      tabIndex={0}
      className="min-h-0 flex-1 overflow-y-auto px-5 py-6 focus-visible:-outline-offset-2"
    >
      <div className="flex flex-col gap-5">
        {messages === undefined ? (
          history.isError ? (
            <ErrorState
              title="We couldn’t load your conversation"
              message={errorMessage(history.error)}
              onRetry={() => void history.refetch()}
            />
          ) : (
            <div className="flex justify-center py-16">
              <Spinner label="Loading your conversation" />
            </div>
          )
        ) : null}

        {messages !== undefined && messageCount === 0 && !thinking ? (
          <AssistantIntro onAsk={onAsk} disabled={pending !== null} />
        ) : null}

        {messageCount > 0 || thinking ? (
          <ol aria-label="Messages" className="flex flex-col gap-5">
            {messages?.map((message) => (
              <MessageItem key={message.id} message={message} />
            ))}
            {inFlight ? (
              <li className="flex flex-col items-end gap-1.5">
                <div className={cn(BUBBLE, USER_BUBBLE)}>
                  <span className="sr-only">You said: </span>
                  {inFlight.question}
                </div>
                <p className="px-1 text-xs text-ink-3">Sending…</p>
              </li>
            ) : null}
          </ol>
        ) : null}

        {thinking ? (
          <div className={cn('self-start rounded-2xl px-4 py-3', ASSISTANT_BUBBLE)}>
            <Spinner label="Thinking" />
          </div>
        ) : null}

        {failed ? (
          <Alert
            tone="bad"
            title={isApiError(failure) && (failure.isNetworkError || failure.code === 'rate_limited') ? errorMessage(failure) : ASSISTANT_UNAVAILABLE}
            action={
              <Button variant="secondary" size="sm" icon={<RotateCw aria-hidden className="size-4" />} onClick={onRetry}>
                Retry
              </Button>
            }
          >
            Your question wasn’t sent, and your conversation hasn’t changed. Try again in a moment.
          </Alert>
        ) : null}
      </div>
    </section>
  )
}
