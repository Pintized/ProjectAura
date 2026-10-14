import { Popover } from 'radix-ui'
import { type ReactNode, useId } from 'react'
import { GLOSSARY, type GlossaryTerm } from '@/lib/glossary'

/**
 * Inline jargon explainer (Scope NFR13; Kalvin's charter responsibility). The term is a real
 * button, so it is reachable by keyboard and touch, unlike a hover-only tooltip. Clicking it
 * opens a short plain-language definition.
 *
 * The button is named by its visible text alone. Terms sit inside table headers, legends and
 * <dt>s, and those take their names from their content, so an aria-label here would turn a
 * column header into "Asset class: what does this mean?" (NFR-UI-002 plain-language labels).
 * The hint is a description instead: a `hidden` element can be referenced by aria-describedby
 * but is left out of every name computed from content. Radix adds aria-haspopup="dialog".
 */
export function Term({ term, children }: { term: GlossaryTerm; children?: ReactNode }) {
  const hintId = useId()
  return (
    <Popover.Root>
      <Popover.Trigger className="cursor-help rounded-sm underline decoration-ink-3 decoration-dotted underline-offset-4 hover:decoration-ink" aria-describedby={hintId}>
        {children ?? term}
      </Popover.Trigger>
      <span id={hintId} hidden>
        Shows a short definition
      </span>
      <Popover.Portal>
        <Popover.Content side="top" sideOffset={6} className="z-50 max-w-xs rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink-2 shadow-lg">
          {/* Names the dialog, so it isn't announced as just "dialog". */}
          <Popover.Title asChild>
            <p className="mb-0.5 font-semibold text-ink capitalize">{term}</p>
          </Popover.Title>
          {GLOSSARY[term]}
          <Popover.Arrow className="fill-surface" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
