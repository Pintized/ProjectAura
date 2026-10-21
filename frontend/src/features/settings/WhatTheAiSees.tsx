import { CircleCheck, CircleMinus, Eye, Lock } from 'lucide-react'
import type { ReactNode } from 'react'
import { AiBadge } from '@/components/AiDisclaimer'
import { Term } from '@/components/Term'
import { cn } from '@/lib/cn'

function Item({ icon, children, muted = false }: { icon: ReactNode; children: ReactNode; muted?: boolean }) {
  return (
    <li className={cn('flex gap-2.5 text-sm', muted ? 'text-ink-3' : 'text-ink-2')}>
      <span className="mt-0.5 shrink-0 [&_svg]:size-4">{icon}</span>
      <span>{children}</span>
    </li>
  )
}

/**
 * Plain-language summary of the masked AI context (FR-LLM-001, Scope NFR3). Each item carries
 * an icon AND words, so whether it's shared never depends on color.
 */
export function WhatTheAiSees({ usesProfile }: { usesProfile: boolean }) {
  const shared = <CircleCheck aria-hidden className="text-accent" />
  const never = <Lock aria-hidden className="text-ink-2" />
  return (
    <section aria-labelledby="what-ai-sees" className="rounded-lg border border-line bg-surface-2 p-4 sm:p-5">
      <h3 id="what-ai-sees" className="flex items-center gap-2 text-sm font-semibold text-ink">
        <Eye aria-hidden className="size-4" />
        What the AI sees
      </h3>
      <p className="mt-1 text-sm text-ink-2">The AI works from a masked summary built on our server: mostly combined totals, never your raw bank records or account numbers.</p>

      <div className="mt-4 grid gap-6 md:grid-cols-2">
        <div>
          <h4 className="text-sm font-medium text-ink">Shared with the AI</h4>
          <ul className="mt-2 space-y-2">
            <Item icon={shared}>Spending totals by category, like Groceries or Dining</Item>
            <Item icon={shared}>Balances grouped by account type: checking, savings, credit, and investment</Item>
            <Item icon={shared}>Monthly income and spending totals from your linked accounts</Item>
            <Item icon={shared}>Your investment mix (percent in stocks, bonds, and cash) and total portfolio value</Item>
            <Item icon={shared}>Each budget’s category, limit, and how much you’ve spent this month</Item>
            <Item icon={shared}>Merchant names for your largest recent purchases and your subscriptions, so it can answer questions like “What did I subscribe to?”</Item>
            <Item icon={shared}>Your first name, used only to greet you</Item>
            {usesProfile ? (
              <>
                <Item icon={shared}>Your risk tolerance and goals, because “Use my profile in AI answers” is on</Item>
                <Item icon={shared}>The monthly income you entered in your profile, if any. Your plan uses it instead of estimating your income from deposits.</Item>
              </>
            ) : (
              <Item icon={<CircleMinus aria-hidden />} muted>
                Not shared right now: your risk tolerance and goals, or the monthly income you entered, because “Use my profile in AI answers” is off
              </Item>
            )}
          </ul>
        </div>
        <div>
          <h4 className="text-sm font-medium text-ink">Never shared</h4>
          <ul className="mt-2 space-y-2">
            <Item icon={never}>Full account numbers. Only the last 2–4 digits are ever stored.</Item>
            <Item icon={never}>Your bank username, password, or any other bank login details</Item>
            <Item icon={never}>
              Any way to move money. Aura Economics has <Term term="read-only access">read-only access</Term>.
            </Item>
          </ul>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-4">
        <AiBadge />
        <p className="text-sm text-ink-2">Every AI answer is labeled like this. It’s educational, not licensed financial advice.</p>
      </div>
    </section>
  )
}
