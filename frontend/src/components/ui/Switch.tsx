import { Switch as RadixSwitch } from 'radix-ui'
import { useId } from 'react'
import { cn } from '@/lib/cn'

export function Switch({ checked, onCheckedChange, label, description, disabled }: { checked: boolean; onCheckedChange: (v: boolean) => void; label: string; description?: string; disabled?: boolean }) {
  const id = useId()
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
        </label>
        {description ? (
          <p id={`${id}-d`} className="text-sm text-ink-2">
            {description}
          </p>
        ) : null}
      </div>
      <RadixSwitch.Root
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        aria-describedby={description ? `${id}-d` : undefined}
        className={cn('relative h-6 w-11 shrink-0 rounded-full bg-switch-off transition-colors data-[state=checked]:bg-accent disabled:opacity-60')}
      >
        <RadixSwitch.Thumb className="block size-5 translate-x-0.5 rounded-full bg-switch-thumb shadow transition-transform data-[state=checked]:translate-x-[22px]" />
      </RadixSwitch.Root>
    </div>
  )
}
