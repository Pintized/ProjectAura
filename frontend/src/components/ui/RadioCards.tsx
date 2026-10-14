import { type ReactNode, type Ref, useId } from 'react'
import { cn } from '@/lib/cn'

export interface RadioCardOption<V extends string> {
  value: V
  label: ReactNode
  description?: ReactNode
  icon?: ReactNode
}

export interface RadioCardsProps<V extends string> {
  legend: ReactNode
  hint?: ReactNode
  error?: string
  options: readonly RadioCardOption<V>[]
  value: V | null | undefined
  onChange: (value: V) => void
  onBlur?: () => void
  name?: string
  required?: boolean
  /** Attached to the first radio so react-hook-form can focus the group on a validation error. */
  inputRef?: Ref<HTMLInputElement>
  /** Grid classes for the option list, e.g. "sm:grid-cols-3". Stacked by default. */
  optionsClassName?: string
  className?: string
}

/**
 * A native fieldset/legend radio group drawn as selectable cards (NFR-UI-001/002). Each card is
 * clickable as a whole, the native radio dot shows the selection (so state is never shown by
 * color alone), and the option description and any error are wired with aria-describedby.
 */
export function RadioCards<V extends string>({
  legend,
  hint,
  error,
  options,
  value,
  onChange,
  onBlur,
  name,
  required,
  inputRef,
  optionsClassName,
  className,
}: RadioCardsProps<V>) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  const errorId = error ? `${id}-error` : undefined
  return (
    <fieldset aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined} className={cn('min-w-0', className)}>
      <legend className="text-sm font-medium text-ink">
        {legend}
        {required ? <span className="font-normal text-ink-3"> (required)</span> : null}
      </legend>
      {hint ? (
        <p id={hintId} className="mt-1 text-sm text-ink-3">
          {hint}
        </p>
      ) : null}
      <div className={cn('mt-3 grid gap-3', optionsClassName)}>
        {options.map((option, index) => {
          const optionId = `${id}-${option.value}`
          const descriptionId = option.description ? `${optionId}-d` : undefined
          const checked = value === option.value
          return (
            <div
              key={option.value}
              className={cn(
                'relative flex items-start gap-3 rounded-lg border p-4 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-focus',
                checked ? 'border-accent bg-accent-soft' : 'border-control-border bg-surface hover:bg-surface-2',
                error && !checked && 'border-bad',
              )}
            >
              <input
                ref={index === 0 ? inputRef : undefined}
                type="radio"
                id={optionId}
                name={name ?? id}
                value={option.value}
                checked={checked}
                required={required}
                onChange={() => onChange(option.value)}
                onBlur={onBlur}
                aria-describedby={[descriptionId, errorId].filter(Boolean).join(' ') || undefined}
                className="mt-0.5 size-4 shrink-0 accent-accent"
              />
              <div className="min-w-0">
                {/* The ::after overlay makes the whole card a click target for this label. */}
                <label htmlFor={optionId} className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-ink after:absolute after:inset-0 after:rounded-lg">
                  {option.icon}
                  {option.label}
                </label>
                {option.description ? (
                  <p id={descriptionId} className="mt-1 text-sm text-ink-2">
                    {option.description}
                  </p>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>
      {error ? (
        <p id={errorId} role="alert" className="mt-2 text-sm font-medium text-bad">
          {error}
        </p>
      ) : null}
    </fieldset>
  )
}
