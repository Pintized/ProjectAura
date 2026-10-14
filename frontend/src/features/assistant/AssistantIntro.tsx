import { GraduationCap, Landmark, MessageCircle, ShieldCheck } from 'lucide-react'
import { useId } from 'react'
import { SUGGESTED_QUESTIONS } from './constants'

/**
 * Empty-conversation state: sets expectations up front (R-01 guardrails: answers come only from
 * the user's own data, nothing moves money, and it is not licensed advice) and offers one-tap starters.
 */
export function AssistantIntro({ onAsk, disabled }: { onAsk: (question: string) => void; disabled: boolean }) {
  const suggestionsId = useId()
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-3">
        <span aria-hidden className="flex size-10 items-center justify-center rounded-full bg-accent-soft text-accent">
          <MessageCircle className="size-5" />
        </span>
        <h3 className="text-base font-semibold text-ink">Questions about your money, answered in plain language</h3>
        <ul className="flex flex-col gap-3 text-sm leading-6 text-ink-2">
          <li className="flex gap-3">
            <Landmark aria-hidden className="mt-1 size-4 shrink-0 text-accent" />
            <span>It answers using only the data from your linked accounts.</span>
          </li>
          <li className="flex gap-3">
            <ShieldCheck aria-hidden className="mt-1 size-4 shrink-0 text-accent" />
            <span>It can’t move money, pay bills, or make trades. It only reads your information.</span>
          </li>
          <li className="flex gap-3">
            <GraduationCap aria-hidden className="mt-1 size-4 shrink-0 text-accent" />
            <span>Its answers are for learning. They aren’t licensed financial advice.</span>
          </li>
        </ul>
      </div>

      <section aria-labelledby={suggestionsId} className="flex flex-col gap-3">
        <h3 id={suggestionsId} className="text-sm font-medium text-ink">
          Try asking
        </h3>
        <ul className="flex flex-col gap-2">
          {SUGGESTED_QUESTIONS.map((question) => (
            <li key={question}>
              <button
                type="button"
                onClick={() => onAsk(question)}
                disabled={disabled}
                className="w-full rounded-lg border border-line bg-surface px-4 py-3 text-left text-sm text-ink transition-colors hover:border-line-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {question}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
