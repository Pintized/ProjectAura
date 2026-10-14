import { type InputHTMLAttributes, forwardRef } from 'react'
import { Input } from '@/components/ui/Field'

/**
 * Text input for a dollar amount with a visible "$" prefix. It's a text field with a decimal
 * keypad (not type="number"), so typed values such as "-5" reach validation unchanged and get
 * a plain-language message instead of being silently dropped by the browser.
 */
export const DollarInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function DollarInput(props, ref) {
  return (
    <div className="relative">
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-sm text-ink-2">
        $
      </span>
      <Input ref={ref} type="text" inputMode="decimal" autoComplete="off" className="tabular pl-7" {...props} />
    </div>
  )
})
